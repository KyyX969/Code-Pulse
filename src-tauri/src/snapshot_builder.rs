use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::Serialize;
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, RwLock};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Serialize, Clone, Debug)]
pub struct BuiltSnapshotResult {
    pub zip_base64: String,
    pub archive_size_bytes: u64,
    pub file_count: usize,
    pub output_dir: String,
    pub command_ran: String,
    pub logs: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct PreviewServerInfo {
    pub preview_id: String,
    pub url: String,
    pub port: u16,
    pub files_served: usize,
}

#[derive(Default)]
pub struct PreviewServerState {
    inner: Mutex<Option<ActivePreviewHandle>>,
}

struct ActivePreviewHandle {
    port: u16,
    active_dir: Arc<RwLock<Option<PathBuf>>>,
}

fn detect_mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn ensure_http_server(state: &PreviewServerState) -> Result<(u16, Arc<RwLock<Option<PathBuf>>>), String> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Gagal mengunci state Preview Server".to_string())?;

    if let Some(existing) = guard.as_ref() {
        return Ok((existing.port, existing.active_dir.clone()));
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Gagal membuka port lokal preview: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Gagal membaca port preview: {e}"))?
        .port();
    drop(listener);

    let addr = format!("127.0.0.1:{port}");
    let server = tiny_http::Server::http(&addr)
        .map_err(|e| format!("Gagal menjalankan server HTTP lokal di {addr}: {e}"))?;

    let active_dir: Arc<RwLock<Option<PathBuf>>> = Arc::new(RwLock::new(None));
    let thread_dir = active_dir.clone();

    std::thread::spawn(move || {
        for request in server.incoming_requests() {
            let root_opt = thread_dir.read().ok().and_then(|g| g.clone());
            let Some(root_dir) = root_opt else {
                let resp = tiny_http::Response::from_string(
                    "CodePulse Team Preview standby — pilih snapshot untuk memulai.",
                )
                .with_status_code(503);
                let _ = request.respond(resp);
                continue;
            };

            let raw_url = request.url();
            let clean_url = raw_url.split('?').next().unwrap_or("/");
            let rel = clean_url.trim_start_matches('/');
            let mut candidate = if rel.is_empty() {
                root_dir.join("index.html")
            } else {
                let mut joined = root_dir.clone();
                for seg in rel.split('/') {
                    if seg.is_empty() || seg == "." || seg == ".." {
                        continue;
                    }
                    joined.push(seg);
                }
                joined
            };

            if candidate.is_dir() {
                candidate = candidate.join("index.html");
            }

            // SPA fallback: route paths without extension to index.html
            if !candidate.exists() && !rel.contains('.') {
                let fallback = root_dir.join("index.html");
                if fallback.exists() {
                    candidate = fallback;
                }
            }

            if !candidate.starts_with(&root_dir) || !candidate.is_file() {
                let resp = tiny_http::Response::from_string("404 Not Found in Team Preview")
                    .with_status_code(404);
                let _ = request.respond(resp);
                continue;
            }

            match fs::read(&candidate) {
                Ok(bytes) => {
                    let mime = detect_mime_type(&candidate);
                    let mut resp = tiny_http::Response::from_data(bytes);
                    if let Ok(h) = tiny_http::Header::from_bytes("Content-Type", mime) {
                        resp.add_header(h);
                    }
                    if let Ok(h) = tiny_http::Header::from_bytes("Cache-Control", "no-store") {
                        resp.add_header(h);
                    }
                    if let Ok(h) =
                        tiny_http::Header::from_bytes("Access-Control-Allow-Origin", "*")
                    {
                        resp.add_header(h);
                    }
                    let _ = request.respond(resp);
                }
                Err(_) => {
                    let resp = tiny_http::Response::from_string("Failed to read preview asset")
                        .with_status_code(500);
                    let _ = request.respond(resp);
                }
            }
        }
    });

    *guard = Some(ActivePreviewHandle {
        port,
        active_dir: active_dir.clone(),
    });

    Ok((port, active_dir))
}

fn find_preview_output_dir(root: &Path, explicit_dir: Option<&str>) -> Option<(PathBuf, String)> {
    if let Some(custom) = explicit_dir.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let p = root.join(custom);
        if p.is_dir() {
            return Some((p, custom.to_string()));
        }
    }

    for candidate in ["dist", "build", "out", "public"] {
        let p = root.join(candidate);
        if p.is_dir() && p.join("index.html").is_file() {
            return Some((p, candidate.to_string()));
        }
    }

    if root.join("index.html").is_file() {
        return Some((root.to_path_buf(), ".".to_string()));
    }

    for candidate in ["dist", "build", "out"] {
        let p = root.join(candidate);
        if p.is_dir() {
            return Some((p, candidate.to_string()));
        }
    }

    None
}

fn package_has_build_script(root: &Path) -> bool {
    let pkg_path = root.join("package.json");
    let Ok(raw) = fs::read_to_string(pkg_path) else {
        return false;
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return false;
    };
    json.get("scripts")
        .and_then(|s| s.get("build"))
        .and_then(|b| b.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
}

fn run_shell_command(root: &Path, command_str: &str) -> Result<Vec<String>, String> {
    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = Command::new("cmd");
        c.args(["/C", command_str]);
        #[cfg(target_os = "windows")]
        c.creation_flags(CREATE_NO_WINDOW);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command_str]);
        c
    };

    cmd.current_dir(root);
    let output = cmd
        .output()
        .map_err(|e| format!("Gagal mengeksekusi perintah `{command_str}`: {e}"))?;

    let mut logs: Vec<String> = Vec::new();
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    for line in stdout.lines().chain(stderr.lines()) {
        let trimmed = line.trim_end();
        if !trimmed.is_empty() {
            logs.push(trimmed.to_string());
        }
    }

    if !output.status.success() {
        let tail = if logs.is_empty() {
            format!("Exit code {:?}", output.status.code())
        } else {
            logs.iter()
                .rev()
                .take(8)
                .cloned()
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join("\n")
        };
        return Err(format!("Build lokal gagal (`{command_str}`):\n{tail}"));
    }

    Ok(logs)
}

fn zip_directory(dir: &Path, is_root_fallback: bool) -> Result<(Vec<u8>, usize), String> {
    let mut buffer = Cursor::new(Vec::new());
    let mut file_count = 0usize;

    {
        let mut zip = ZipWriter::new(&mut buffer);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        for entry in WalkDir::new(dir)
            .into_iter()
            .filter_entry(|e| {
                if !is_root_fallback {
                    return true;
                }
                let name = e.file_name().to_str().unwrap_or("");
                ![
                    "node_modules",
                    ".git",
                    "target",
                    ".codepulse-preview",
                    ".vercel",
                    ".next",
                ]
                .contains(&name)
            })
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let Ok(rel) = path.strip_prefix(dir) else {
                continue;
            };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if rel_str.is_empty() {
                continue;
            }

            let mut file = File::open(path)
                .map_err(|e| format!("Gagal membuka berkas preview {rel_str}: {e}"))?;
            let mut contents = Vec::new();
            file.read_to_end(&mut contents)
                .map_err(|e| format!("Gagal membaca berkas preview {rel_str}: {e}"))?;

            zip.start_file(&rel_str, options)
                .map_err(|e| format!("Gagal mengompres {rel_str}: {e}"))?;
            zip.write_all(&contents)
                .map_err(|e| format!("Gagal menulis arsip {rel_str}: {e}"))?;
            file_count += 1;
        }

        zip.finish()
            .map_err(|e| format!("Gagal menyelesaikan arsip zip: {e}"))?;
    }

    Ok((buffer.into_inner(), file_count))
}

pub fn build_and_zip_snapshot(
    root_path: &str,
    build_command: Option<String>,
    output_dir: Option<String>,
) -> Result<BuiltSnapshotResult, String> {
    let root = Path::new(root_path);
    if !root.exists() || !root.is_dir() {
        return Err("Direktori proyek tidak valid atau tidak ditemukan.".to_string());
    }

    let mut logs: Vec<String> = Vec::new();
    let chosen_cmd = build_command
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            if package_has_build_script(root) {
                Some("npm run build".to_string())
            } else {
                None
            }
        });

    let command_ran = if let Some(ref cmd_str) = chosen_cmd {
        logs.push(format!("[CodePulse Builder] Menjalankan `{cmd_str}` di {root_path}..."));
        let cmd_logs = run_shell_command(root, cmd_str)?;
        logs.extend(cmd_logs);
        cmd_str.clone()
    } else {
        logs.push("[CodePulse Builder] Mode proyek statis terdeteksi (mengemas direktori web langsung).".to_string());
        "static-pack".to_string()
    };

    let (resolved_dir, resolved_label) = find_preview_output_dir(root, output_dir.as_deref())
        .ok_or_else(|| {
            "Tidak ditemukan folder output build (`dist/`, `build/`, `out/`) maupun `index.html`."
                .to_string()
        })?;

    logs.push(format!(
        "[CodePulse Builder] Mengompres output dari `{resolved_label}` ke arsip .zip..."
    ));

    let (zip_bytes, file_count) = zip_directory(&resolved_dir, resolved_label == ".")?;
    if file_count == 0 {
        return Err(format!(
            "Folder output `{resolved_label}` kosong — tidak ada berkas untuk dipratinjau."
        ));
    }

    let archive_size_bytes = zip_bytes.len() as u64;
    let zip_base64 = BASE64.encode(&zip_bytes);
    logs.push(format!(
        "[CodePulse Builder] Selesai: {file_count} berkas ({:.1} KB terkompresi).",
        archive_size_bytes as f64 / 1024.0
    ));

    Ok(BuiltSnapshotResult {
        zip_base64,
        archive_size_bytes,
        file_count,
        output_dir: resolved_label,
        command_ran,
        logs,
    })
}

pub fn extract_and_serve_preview(
    state: &PreviewServerState,
    preview_id: &str,
    zip_base64: &str,
) -> Result<PreviewServerInfo, String> {
    let safe_id: String = preview_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    if safe_id.is_empty() {
        return Err("ID preview tidak valid.".to_string());
    }

    let zip_bytes = BASE64
        .decode(zip_base64.as_bytes())
        .map_err(|e| format!("Arsip preview tidak valid (base64): {e}"))?;

    let target_dir = std::env::temp_dir()
        .join("codepulse-desktop-previews")
        .join(&safe_id);

    if target_dir.exists() {
        let _ = fs::remove_dir_all(&target_dir);
    }
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Gagal menyiapkan cache preview lokal: {e}"))?;

    let reader = Cursor::new(zip_bytes);
    let mut archive = ZipArchive::new(reader)
        .map_err(|e| format!("Gagal membuka arsip .zip preview: {e}"))?;

    let mut files_served = 0usize;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Gagal membaca entri zip #{i}: {e}"))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_owned()) else {
            continue;
        };
        let out_path = target_dir.join(rel_path);

        if entry.is_dir() {
            let _ = fs::create_dir_all(&out_path);
            continue;
        }

        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Gagal membuat folder ekstrak preview: {e}"))?;
        }

        let mut out_file = File::create(&out_path)
            .map_err(|e| format!("Gagal menulis berkas preview: {e}"))?;
        std::io::copy(&mut entry, &mut out_file)
            .map_err(|e| format!("Gagal mengekstrak berkas preview: {e}"))?;
        files_served += 1;
    }

    let (port, active_dir) = ensure_http_server(state)?;
    if let Ok(mut guard) = active_dir.write() {
        *guard = Some(target_dir);
    }

    Ok(PreviewServerInfo {
        preview_id: safe_id,
        url: format!("http://127.0.0.1:{port}/"),
        port,
        files_served,
    })
}

pub fn clear_active_preview(state: &PreviewServerState) {
    if let Ok(guard) = state.inner.lock() {
        if let Some(handle) = guard.as_ref() {
            if let Ok(mut dir_guard) = handle.active_dir.write() {
                *dir_guard = None;
            }
        }
    }
}

