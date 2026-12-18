use http::header::{HeaderValue, CACHE_CONTROL, CONTENT_TYPE};
use http::{Method, Request, Response, StatusCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const DEFAULT_OTA_BASE_URL: &str = "https://opensource-codepulse.vercel.app";
const EMBEDDED_MANIFEST_RAW: &str = include_str!("../../dist/desktop-manifest.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtaManifestFile {
    pub path: String,
    pub sha256: String,
    pub size_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtaManifest {
    pub schema_version: u32,
    pub native_version: String,
    pub bundle_hash: String,
    pub built_at: String,
    pub total_bytes: usize,
    pub files: Vec<OtaManifestFile>,
}

#[derive(Debug, Clone)]
pub struct ActiveOtaBundle {
    pub files_dir: PathBuf,
    pub manifest: OtaManifest,
}

pub struct OtaState {
    pub ota_root: PathBuf,
    pub embedded_manifest: OtaManifest,
    pub active: Arc<RwLock<Option<ActiveOtaBundle>>>,
    pub checking: AtomicBool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtaStatusInfo {
    pub source: String,
    pub native_version: String,
    pub active_hash: String,
    pub built_at: String,
    pub file_count: usize,
    pub ota_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtaCheckResult {
    pub status: String,
    pub source: String,
    pub active_hash: String,
    pub latest_hash: String,
    pub built_at: String,
    pub files_downloaded: usize,
    pub total_bytes: usize,
    pub message: String,
}

fn parse_embedded_manifest() -> OtaManifest {
    serde_json::from_str(EMBEDDED_MANIFEST_RAW).unwrap_or_else(|_| OtaManifest {
        schema_version: 1,
        native_version: env!("CARGO_PKG_VERSION").to_string(),
        bundle_hash: "embedded".to_string(),
        built_at: String::new(),
        total_bytes: 0,
        files: Vec::new(),
    })
}

fn major_minor_tuple(ver: &str) -> Option<(u64, u64)> {
    let mut parts = ver.trim().trim_start_matches('v').split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor))
}

fn is_compatible_native_version(remote: &str, local: &str) -> bool {
    match (major_minor_tuple(remote), major_minor_tuple(local)) {
        (Some(r), Some(l)) => r == l,
        _ => true,
    }
}

fn normalize_rel_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim().trim_start_matches('/');
    if trimmed.is_empty() || trimmed.contains('\\') || trimmed.contains(':') {
        return None;
    }
    let path = Path::new(trimmed);
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Normal(part) => out.push(part),
            _ => return None,
        }
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn mime_type_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("txt") => "text/plain; charset=utf-8",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

fn validate_bundle_dir(files_dir: &Path, manifest: &OtaManifest) -> bool {
    if manifest.schema_version != 1 || manifest.files.is_empty() {
        return false;
    }
    let mut has_index = false;
    for entry in &manifest.files {
        let Some(rel) = normalize_rel_path(&entry.path) else {
            return false;
        };
        if rel == Path::new("index.html") {
            has_index = true;
        }
        let target = files_dir.join(&rel);
        let Ok(meta) = fs::metadata(&target) else {
            return false;
        };
        if !meta.is_file() || meta.len() as usize != entry.size_bytes {
            return false;
        }
    }
    has_index
}

pub fn init_ota_state(app: &AppHandle) -> OtaState {
    let base_dir = app
        .path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("com.propscode.codepulse"));
    let ota_root = base_dir.join("ota");
    let embedded_manifest = parse_embedded_manifest();

    let active_dir = ota_root.join("active");
    let manifest_path = active_dir.join("manifest.json");
    let files_dir = active_dir.join("files");

    let mut initial_active: Option<ActiveOtaBundle> = None;

    if let Ok(raw) = fs::read_to_string(&manifest_path) {
        if let Ok(cached_manifest) = serde_json::from_str::<OtaManifest>(&raw) {
            let compatible = is_compatible_native_version(
                &cached_manifest.native_version,
                env!("CARGO_PKG_VERSION"),
            );
            let newer_than_embedded = cached_manifest.bundle_hash != embedded_manifest.bundle_hash
                && (embedded_manifest.built_at.is_empty()
                    || cached_manifest.built_at > embedded_manifest.built_at);

            if compatible && newer_than_embedded && validate_bundle_dir(&files_dir, &cached_manifest)
            {
                initial_active = Some(ActiveOtaBundle {
                    files_dir,
                    manifest: cached_manifest,
                });
            } else {
                // Embedded binary is newer or cache is incompatible/incomplete -> prune stale OTA
                let _ = fs::remove_dir_all(&active_dir);
            }
        }
    }

    OtaState {
        ota_root,
        embedded_manifest,
        active: Arc::new(RwLock::new(initial_active)),
        checking: AtomicBool::new(false),
    }
}

pub fn intercept_web_resource(
    active_lock: &Arc<RwLock<Option<ActiveOtaBundle>>>,
    request: Request<Vec<u8>>,
    response: &mut Response<Cow<'static, [u8]>>,
) {
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return;
    }

    let scheme = request.uri().scheme_str().unwrap_or_default();
    let host = request.uri().host().unwrap_or_default();
    if scheme != "tauri" && host != "tauri.localhost" {
        return;
    }

    let Ok(guard) = active_lock.read() else {
        return;
    };
    let Some(bundle) = guard.as_ref() else {
        return;
    };

    let raw_path = request.uri().path();
    let trimmed = raw_path.trim_start_matches('/');
    let rel_str = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };

    let Some(rel_path) = normalize_rel_path(rel_str) else {
        return;
    };

    let direct_candidate = bundle.files_dir.join(&rel_path);
    let target_path = if direct_candidate.is_file() {
        direct_candidate
    } else if rel_path.extension().is_none() {
        // SPA client route fallback (e.g. /login, /signup)
        let html_fallback = bundle.files_dir.join("index.html");
        if !html_fallback.is_file() {
            return;
        }
        html_fallback
    } else {
        return;
    };

    let Ok(bytes) = fs::read(&target_path) else {
        return;
    };

    let mime = mime_type_for_path(&target_path);
    *response.status_mut() = StatusCode::OK;
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static(mime));
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    *response.body_mut() = Cow::Owned(bytes);
}

pub fn get_status(state: &OtaState) -> OtaStatusInfo {
    let guard = state.active.read().ok();
    if let Some(bundle) = guard.as_ref().and_then(|g| g.as_ref()) {
        return OtaStatusInfo {
            source: "ota".to_string(),
            native_version: env!("CARGO_PKG_VERSION").to_string(),
            active_hash: bundle.manifest.bundle_hash.clone(),
            built_at: bundle.manifest.built_at.clone(),
            file_count: bundle.manifest.files.len(),
            ota_dir: state.ota_root.to_string_lossy().to_string(),
        };
    }

    OtaStatusInfo {
        source: "embedded".to_string(),
        native_version: env!("CARGO_PKG_VERSION").to_string(),
        active_hash: state.embedded_manifest.bundle_hash.clone(),
        built_at: state.embedded_manifest.built_at.clone(),
        file_count: state.embedded_manifest.files.len(),
        ota_dir: state.ota_root.to_string_lossy().to_string(),
    }
}

pub async fn check_and_install_update(
    state: &OtaState,
    base_url: Option<String>,
) -> Result<OtaCheckResult, String> {
    if state
        .checking
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        let status = get_status(state);
        return Ok(OtaCheckResult {
            status: "busy".to_string(),
            source: status.source,
            active_hash: status.active_hash.clone(),
            latest_hash: status.active_hash,
            built_at: status.built_at,
            files_downloaded: 0,
            total_bytes: 0,
            message: "Pemeriksaan pembaruan OTA sedang berjalan.".to_string(),
        });
    }

    let result = check_and_install_inner(state, base_url).await;
    state.checking.store(false, Ordering::SeqCst);
    result
}

async fn check_and_install_inner(
    state: &OtaState,
    base_url: Option<String>,
) -> Result<OtaCheckResult, String> {
    let raw_base = base_url
        .unwrap_or_default()
        .trim()
        .trim_end_matches('/')
        .to_string();
    let clean_base = if raw_base.starts_with("https://") || raw_base.starts_with("http://") {
        raw_base
    } else {
        DEFAULT_OTA_BASE_URL.to_string()
    };

    let current_status = get_status(state);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Gagal membuat klien HTTP OTA: {e}"))?;

    let manifest_url = format!("{clean_base}/desktop-manifest.json?_ts={ts}");
    let resp = client
        .get(&manifest_url)
        .header("Cache-Control", "no-cache")
        .send()
        .await
        .map_err(|e| format!("Tidak dapat menghubungi server OTA: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Manifest OTA belum tersedia (HTTP {}).",
            resp.status().as_u16()
        ));
    }

    let remote: OtaManifest = resp
        .json()
        .await
        .map_err(|e| format!("Format desktop-manifest.json tidak valid: {e}"))?;

    if remote.schema_version != 1 || remote.files.is_empty() {
        return Err("Manifest OTA kosong atau skema tidak didukung.".to_string());
    }

    if !is_compatible_native_version(&remote.native_version, env!("CARGO_PKG_VERSION")) {
        return Ok(OtaCheckResult {
            status: "native_update_required".to_string(),
            source: current_status.source,
            active_hash: current_status.active_hash,
            latest_hash: remote.bundle_hash,
            built_at: remote.built_at,
            files_downloaded: 0,
            total_bytes: remote.total_bytes,
            message: format!(
                "Rilis desktop native v{} memerlukan installer baru.",
                remote.native_version
            ),
        });
    }

    let is_same_as_active = remote.bundle_hash == current_status.active_hash;
    let is_older_than_embedded = !state.embedded_manifest.built_at.is_empty()
        && remote.built_at <= state.embedded_manifest.built_at
        && remote.bundle_hash != current_status.active_hash;

    if is_same_as_active || is_older_than_embedded {
        return Ok(OtaCheckResult {
            status: "up_to_date".to_string(),
            source: current_status.source,
            active_hash: current_status.active_hash.clone(),
            latest_hash: current_status.active_hash,
            built_at: current_status.built_at,
            files_downloaded: 0,
            total_bytes: 0,
            message: "Aplikasi sudah menjalankan UI versi terbaru.".to_string(),
        });
    }

    let active_dir = state.ota_root.join("active");
    let active_files_dir = active_dir.join("files");
    let short_hash: String = remote.bundle_hash.chars().take(12).collect();
    let staging_dir = state.ota_root.join(format!("staging-{short_hash}"));
    let staging_files_dir = staging_dir.join("files");

    if staging_dir.exists() {
        let _ = fs::remove_dir_all(&staging_dir);
    }
    fs::create_dir_all(&staging_files_dir)
        .map_err(|e| format!("Gagal membuat folder staging OTA: {e}"))?;

    let mut files_downloaded = 0usize;

    for entry in &remote.files {
        let Some(rel_path) = normalize_rel_path(&entry.path) else {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(format!("Path berkas OTA tidak aman: {}", entry.path));
        };

        let target_file = staging_files_dir.join(&rel_path);
        if let Some(parent) = target_file.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Gagal membuat subfolder staging OTA: {e}"))?;
        }

        // Reuse unchanged local asset from active OTA cache if SHA-256 already matches
        let existing_active_file = active_files_dir.join(&rel_path);
        let mut reused = false;
        if existing_active_file.is_file() {
            if let Ok(existing_bytes) = fs::read(&existing_active_file) {
                if existing_bytes.len() == entry.size_bytes
                    && sha256_hex(&existing_bytes) == entry.sha256
                {
                    fs::write(&target_file, &existing_bytes)
                        .map_err(|e| format!("Gagal menyalin aset OTA lokal: {e}"))?;
                    reused = true;
                }
            }
        }

        if !reused {
            let asset_url = format!("{clean_base}/{}", entry.path.trim_start_matches('/'));
            let asset_resp = client
                .get(&asset_url)
                .header("Cache-Control", "no-cache")
                .send()
                .await
                .map_err(|e| format!("Gagal mengunduh aset {}: {e}", entry.path))?;

            if !asset_resp.status().is_success() {
                let _ = fs::remove_dir_all(&staging_dir);
                return Err(format!(
                    "Gagal mengunduh {} (HTTP {})",
                    entry.path,
                    asset_resp.status().as_u16()
                ));
            }

            let bytes = asset_resp
                .bytes()
                .await
                .map_err(|e| format!("Gagal membaca isi {}: {e}", entry.path))?;

            if bytes.len() != entry.size_bytes || sha256_hex(&bytes) != entry.sha256 {
                let _ = fs::remove_dir_all(&staging_dir);
                return Err(format!(
                    "Verifikasi integritas SHA-256 gagal pada berkas {}",
                    entry.path
                ));
            }

            fs::write(&target_file, &bytes)
                .map_err(|e| format!("Gagal menyimpan berkas {}: {e}", entry.path))?;
            files_downloaded += 1;
        }
    }

    let manifest_bytes = serde_json::to_vec_pretty(&remote)
        .map_err(|e| format!("Gagal serialisasi manifest OTA: {e}"))?;
    fs::write(staging_dir.join("manifest.json"), manifest_bytes)
        .map_err(|e| format!("Gagal menulis manifest OTA: {e}"))?;

    let backup_dir = state.ota_root.join("backup");
    if backup_dir.exists() {
        let _ = fs::remove_dir_all(&backup_dir);
    }

    // Hold write lock across directory swap so requests never observe partial directory
    {
        let mut guard = state
            .active
            .write()
            .map_err(|_| "Lock state OTA terganggu".to_string())?;

        if active_dir.exists() {
            fs::rename(&active_dir, &backup_dir)
                .map_err(|e| format!("Gagal mencadangkan OTA lama: {e}"))?;
        }
        if let Err(err) = fs::rename(&staging_dir, &active_dir) {
            if backup_dir.exists() {
                let _ = fs::rename(&backup_dir, &active_dir);
            }
            return Err(format!("Gagal mengaktifkan bundle OTA baru: {err}"));
        }

        *guard = Some(ActiveOtaBundle {
            files_dir: active_dir.join("files"),
            manifest: remote.clone(),
        });
    }

    if backup_dir.exists() {
        let _ = fs::remove_dir_all(&backup_dir);
    }

    Ok(OtaCheckResult {
        status: "updated".to_string(),
        source: "ota".to_string(),
        active_hash: remote.bundle_hash.clone(),
        latest_hash: remote.bundle_hash,
        built_at: remote.built_at,
        files_downloaded,
        total_bytes: remote.total_bytes,
        message: "Pembaruan UI berhasil diunduh dan siap diterapkan tanpa installer .exe."
            .to_string(),
    })
}

pub fn clear_ota_cache(state: &OtaState) -> Result<OtaStatusInfo, String> {
    {
        let mut guard = state
            .active
            .write()
            .map_err(|_| "Lock state OTA terganggu".to_string())?;
        *guard = None;
    }
    let active_dir = state.ota_root.join("active");
    if active_dir.exists() {
        fs::remove_dir_all(&active_dir)
            .map_err(|e| format!("Gagal menghapus cache OTA: {e}"))?;
    }
    Ok(get_status(state))
}

