use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use similar::TextDiff;
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use walkdir::{DirEntry, WalkDir};

const MAX_SYNC_FILE_BYTES: u64 = 10 * 1024 * 1024; // 10 MB per file safety cap

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FileManifestEntry {
    pub relative_path: String,
    pub hash: String,
    pub size: u64,
    pub is_text: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DiffSummary {
    pub added: Vec<String>,
    pub modified: Vec<String>,
    pub deleted: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SyncFilePayload {
    pub relative_path: String,
    pub hash: String,
    pub size: u64,
    pub encoding: String, // "utf8" | "base64"
    pub content: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct ApplySnapshotResult {
    pub written: usize,
    pub deleted: usize,
}

pub fn is_ignored_dir_or_file(entry: &DirEntry) -> bool {
    let name = entry.file_name().to_str().unwrap_or("");
    let ignored_names = [
        "node_modules",
        ".git",
        ".next",
        "dist",
        "build",
        "target",
        ".vscode",
        ".idea",
        ".vercel",
        ".codepulse-preview",
        "__pycache__",
        ".venv",
    ];
    if ignored_names.contains(&name) {
        return true;
    }
    false
}

fn sanitize_relative_path(root: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let clean = relative_path.replace('\\', "/");
    let rel = Path::new(&clean);
    if rel.is_absolute() {
        return Err(format!("Path tidak diizinkan (absolut): {relative_path}"));
    }
    for comp in rel.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Path traversal ditolak: {relative_path}"));
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }
    Ok(root.join(rel))
}

fn is_probably_text(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return true;
    }
    if bytes.contains(&0) {
        return false;
    }
    std::str::from_utf8(bytes).is_ok()
}

pub fn scan_local_project(root_path: &str) -> Result<Vec<FileManifestEntry>, String> {
    let root = Path::new(root_path);
    if !root.exists() || !root.is_dir() {
        return Err("Direktori proyek lokal tidak valid atau tidak ditemukan.".to_string());
    }

    let mut manifest = Vec::new();

    for entry in WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| !is_ignored_dir_or_file(e))
        .filter_map(|e| e.ok())
    {
        if entry.file_type().is_file() {
            let path = entry.path();
            if let Ok(meta) = fs::metadata(path) {
                if meta.len() > MAX_SYNC_FILE_BYTES {
                    continue;
                }
            }
            if let Ok(bytes) = fs::read(path) {
                let mut hasher = Sha256::new();
                hasher.update(&bytes);
                let hash = hex::encode(hasher.finalize());
                let is_text = is_probably_text(&bytes);

                if let Ok(rel_path) = path.strip_prefix(root) {
                    manifest.push(FileManifestEntry {
                        relative_path: rel_path.to_string_lossy().replace('\\', "/"),
                        hash,
                        size: bytes.len() as u64,
                        is_text,
                    });
                }
            }
        }
    }

    manifest.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    Ok(manifest)
}

pub fn compare_manifests(
    local: Vec<FileManifestEntry>,
    remote: Vec<FileManifestEntry>,
) -> DiffSummary {
    let local_map: HashMap<String, String> = local
        .into_iter()
        .map(|f| (f.relative_path, f.hash))
        .collect();
    let remote_map: HashMap<String, String> = remote
        .into_iter()
        .map(|f| (f.relative_path, f.hash))
        .collect();

    let mut added = Vec::new();
    let mut modified = Vec::new();
    let mut deleted = Vec::new();

    for (path, local_hash) in &local_map {
        match remote_map.get(path) {
            None => added.push(path.clone()),
            Some(remote_hash) if remote_hash != local_hash => modified.push(path.clone()),
            _ => {}
        }
    }

    for path in remote_map.keys() {
        if !local_map.contains_key(path) {
            deleted.push(path.clone());
        }
    }

    added.sort();
    modified.sort();
    deleted.sort();

    DiffSummary {
        added,
        modified,
        deleted,
    }
}

pub fn read_local_files_content(
    root_path: &str,
    relative_paths: Vec<String>,
) -> Result<Vec<SyncFilePayload>, String> {
    let root = Path::new(root_path);
    if !root.exists() || !root.is_dir() {
        return Err("Direktori proyek lokal tidak valid.".to_string());
    }

    let mut payloads = Vec::new();
    for rel in relative_paths {
        let full_path = sanitize_relative_path(root, &rel)?;
        if !full_path.is_file() {
            continue;
        }
        let bytes = fs::read(&full_path)
            .map_err(|e| format!("Gagal membaca {rel}: {e}"))?;
        if (bytes.len() as u64) > MAX_SYNC_FILE_BYTES {
            continue;
        }

        let mut hasher = Sha256::new();
        hasher.update(&bytes);
        let hash = hex::encode(hasher.finalize());
        let size = bytes.len() as u64;

        let (encoding, content) = match String::from_utf8(bytes.clone()) {
            Ok(text) if !bytes.contains(&0) => ("utf8".to_string(), text),
            _ => ("base64".to_string(), BASE64.encode(&bytes)),
        };

        payloads.push(SyncFilePayload {
            relative_path: rel.replace('\\', "/"),
            hash,
            size,
            encoding,
            content,
        });
    }

    Ok(payloads)
}

pub fn compute_text_diff(old_text: &str, new_text: &str, file_path: &str) -> String {
    let diff = TextDiff::from_lines(old_text, new_text);
    diff.unified_diff()
        .context_radius(3)
        .header(&format!("remote/{file_path}"), &format!("local/{file_path}"))
        .to_string()
}

pub fn apply_remote_snapshot(
    root_path: &str,
    files: Vec<SyncFilePayload>,
    deleted_paths: Vec<String>,
) -> Result<ApplySnapshotResult, String> {
    let root = Path::new(root_path);
    if !root.exists() || !root.is_dir() {
        return Err("Direktori proyek tujuan tidak valid.".to_string());
    }

    let mut written = 0usize;
    let mut deleted = 0usize;

    for file in files {
        let target = sanitize_relative_path(root, &file.relative_path)?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Gagal membuat folder untuk {}: {e}", file.relative_path))?;
        }
        let bytes = if file.encoding == "base64" {
            BASE64
                .decode(file.content.as_bytes())
                .map_err(|e| format!("Gagal mendekode base64 {}: {e}", file.relative_path))?
        } else {
            file.content.into_bytes()
        };
        fs::write(&target, &bytes)
            .map_err(|e| format!("Gagal menulis {}: {e}", file.relative_path))?;
        written += 1;
    }

    for rel in deleted_paths {
        let target = sanitize_relative_path(root, &rel)?;
        if target.exists() && target.is_file() {
            fs::remove_file(&target).map_err(|e| format!("Gagal menghapus {rel}: {e}"))?;
            deleted += 1;
        }
    }

    Ok(ApplySnapshotResult { written, deleted })
}

