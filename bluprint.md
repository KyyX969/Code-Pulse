# BLUEPRINT.md — CodePulse Desktop (Rust + Tauri v2)
**Arsitektur Zero-Git Collaboration, In-App Team Preview, & Native OS Notification**

---

## 1. Ringkasan Eksekutif & Latar Belakang Masalah
**CodePulse Desktop** adalah evolusi platform manajemen proyek dan kolaborasi *developer* yang dirancang untuk memangkas hambatan teknis awal (*onboarding friction*) pada tim kecil, mahasiswa, dan pengembang pemula.

### 1.1 Identifikasi Masalah (Hasil Pengujian Lapangan)
Berdasarkan pengujian awal terhadap pengguna, ketergantungan pada ekosistem eksternal seperti **Git/GitHub** (untuk sinkronisasi kode) dan **Vercel/Netlify** (untuk pratinjau aplikasi) menimbulkan beberapa kendala utama:
1. **Kurva Belajar Tinggi:** Tidak semua anggota tim memiliki akun GitHub atau menguasai alur perintah Git CLI (`commit`, `push`, `pull`, `merge`).
2. **Fragmentasi Alat Kerja:** Tim harus berpindah-pindah antar 4 layanan berbeda—Trello (Kanban), GitHub (kode), Vercel (*preview*), dan Discord/Zoom (*screen-sharing*).
3. **Keterbatasan Web Browser:** Aplikasi berbasis web terisolasi di dalam *sandbox* browser sehingga tidak dapat memantau folder proyek lokal secara otomatis maupun berjalan secara persisten di latar belakang setelah tab ditutup.

### 1.2 Solusi Arsitektur (Rust + Tauri v2)
CodePulse bermigrasi dari aplikasi web menjadi aplikasi desktop *native* lintas platform dengan menggabungkan **Frontend React + TypeScript** (untuk UI modern dan WebRTC) dengan **Backend Core Rust** (untuk akses sistem operasi dan pemrosesan lokal).

* **Efisiensi Resource:** Menggunakan *WebView* bawaan OS (`WebView2` di Windows) dengan konsumsi RAM hanya **30–55 MB** saat *idle* dan ukuran *installer* **6–10 MB**.
* **Zero-Git Collaboration:** Mesin pemindai dan pembanding file lokal berbasis Rust (`SHA-256 Diffing Engine`) yang memungkinkan sinkronisasi kode antar anggota tim secara 1-klik tanpa wajib menginstal Git atau memiliki akun GitHub.
* **In-App Team Snapshot Preview:** Mekanisme *build* lokal otomatis dan pratinjau aplikasi privat di dalam jendela CodePulse tanpa perlu konfigurasi *hosting* publik.
* **Persistensi Latar Belakang & Native Notification:** Berjalan sebagai *background daemon* di *System Tray* dan memicu notifikasi *toast* asli sistem operasi secara *real-time*.

---

## 2. Arsitektur Sistem (Hybrid Cloud-Native Desktop)

Sistem menerapkan arsitektur **Hybrid Client-Server**: klien desktop mengeksekusi tugas pemindaian berkas lokal, *build*, dan interaksi OS menggunakan Rust, sementara sinkronisasi papan Kanban, penyimpanan *snapshot*, dan autentikasi dikelola secara terpusat melalui Supabase.

```text
+-------------------------------------------------------------------------+
|                       CLIENT: CODEPULSE.EXE (LOCAL)                     |
|                                                                         |
|  +-------------------------------+   +-------------------------------+  |
|  |     FRONTEND (WebView2)       |   |     BACKEND CORE (Rust)       |  |
|  | - React 18 + TypeScript       |   | - Tauri v2 Runtime Engine     |  |
|  | - Tailwind CSS & Kanban UI    |<->| - System Tray & Window Mgr    |  |
|  | - WebRTC Live Screen-Sharing  |IPC| - Native OS Toast Notifier    |  |
|  | - In-App Preview Viewer       |   | - Zero-Git SHA-256 Diff Engine|  |
|  | - Supabase JS Realtime Client |   | - Snapshot Builder & Zipper   |  |
|  +-------------------------------+   +-------------------------------+  |
+------------------|-----------------------------------|------------------+
                   | HTTPS / WSS (Realtime)            | Native File I/O
                   v                                   v
+-------------------------------------+   +-------------------------------+
|       CLOUD BACKEND (Supabase)      |   |      LOCAL PROJECT FOLDER     |
| - PostgreSQL (Kanban & Manifest)    |   | - Pemindaian Struktur File    |
| - Supabase Realtime (Live Sync)     |   | - Komputasi Hash SHA-256      |
| - Supabase Storage (Zip & Snapshots)|   | - Eksekusi Build Lokal        |
| - Auth (Email / OAuth)              |   | - Penulisan File Hasil Sync   |
+-------------------------------------+   +-------------------------------+
```

---

## 3. Alur Kerja Fitur Utama

### 3.1 Zero-Git File Diffing & Sync Engine
Menggantikan ketergantungan pada Git CLI untuk sinkronisasi proyek tim:
1. **Penautan Folder Lokal:** Pengguna memilih direktori proyek di komputer menggunakan dialog *native* OS.
2. **Pemindaian & Hashing (`SHA-256`):** Rust memindai seluruh file di dalam folder (mengabaikan direktori berat seperti `node_modules`, `.next`, `dist`, `.git`) dan menghasilkan sidik jari digital (*hash*) untuk setiap berkas.
3. **Deteksi Perubahan Otomatis:** Rust membandingkan *hash* berkas lokal dengan *manifest* versi terbaru di database Supabase untuk mengklasifikasikan perubahan secara otomatis:
   * **Added:** Berkas baru yang belum ada di *cloud*.
   * **Modified:** Berkas yang isinya berubah (lengkap dengan perbandingan baris kode).
   * **Deleted:** Berkas yang dihapus dari direktori.
4. **1-Klik Sync (Push/Pull):** Anggota tim dapat mengunggah perubahan (*Push Snapshot*) atau menyelaraskan folder lokal mereka dengan versi terbaru tim (*Pull Sync*) hanya melalui satu tombol di antarmuka aplikasi.

### 3.2 In-App Team Snapshot Preview (Pratinjau Internal Tim)
Menggantikan kebutuhan deployment Vercel/Netlify untuk keperluan pengujian internal tim:
1. **Quick Build & Publish:** Ketika fitur selesai dikerjakan, pengguna menekan tombol **"Publish Team Preview"** di dalam CodePulse.
2. **Kompilasi & Kompresi Lokal:** Rust menjalankan perintah *build* proyek secara senyap di latar belakang, mengompres hasil kompilasi (`dist/` atau `build/`) menjadi arsip `.zip`, dan mengunggahnya ke bucket privat **Supabase Storage**.
3. **Isolasi Pratinjau di Dalam Aplikasi:** Anggota tim lain menerima notifikasi bahwa versi pratinjau baru tersedia. Saat membuka tab **"Team Preview"**, Rust mengunduh arsip hasil *build* ke *cache* lokal dan menyajikannya melalui *embedded local HTTP server* langsung di dalam *frame* aplikasi CodePulse secara aman dan terisolasi.

### 3.3 System Tray & Native OS Toast Notification
1. **Minimize to Tray:** Menekan tombol tutup (`X`) menyembunyikan jendela utama ke ikon *System Tray* Windows tanpa memutus koneksi *real-time*.
2. **Pemicu Notifikasi OS:** Aplikasi memunculkan *pop-up* notifikasi asli sistem operasi beserta suara peringatan untuk peristiwa penting:
   * Perpindahan kartu tugas di papan Kanban atau penugasan baru (*assignment*).
   * Perubahan kode yang diunggah oleh anggota tim (*Zero-Git Push*).
   * Ketersediaan versi *Team Snapshot Preview* baru untuk diuji.

---

## 4. Struktur Direktori Proyek

```text
codepulse-desktop/
├── src/                            # Kode Frontend React + TypeScript (Eksisting)
│   ├── components/
│   │   ├── kanban/                 # Papan Kanban Drag & Drop
│   │   ├── sync/                   # UI Zero-Git Diff Viewer & Sync Controls
│   │   ├── preview/                # In-App Team Snapshot Preview Frame
│   │   └── webrtc/                 # Modul Live Screen-Sharing & Voice
│   ├── hooks/
│   │   ├── useTauriEvents.ts       # Listener event dari Rust backend ke React
│   │   ├── useNativeNotif.ts       # Wrapper pemanggilan OS Toast Notification
│   │   └── useZeroGitSync.ts       # Manajemen state pemindaian & sinkronisasi file
│   ├── lib/
│   │   ├── supabase.ts             # Konfigurasi Supabase Client & Storage
│   │   └── tauriBridge.ts          # Abstraksi fungsi invoke() ke Rust commands
│   └── App.tsx
├── src-tauri/                      # Core Engine Rust & Konfigurasi Desktop
│   ├── Cargo.toml                  # Daftar dependencies & crates Rust
│   ├── tauri.conf.json             # Konfigurasi Window, Tray, & Bundle Installer
│   ├── capabilities/
│   │   └── default.json            # Access Control List (ACL) izin sistem Tauri v2
│   └── src/
│       ├── main.rs                 # Entry point binary executable
│       ├── lib.rs                  # Registrasi plugin & IPC command handlers
│       ├── tray.rs                 # Konfigurasi System Tray & menu konteks
│       ├── diff_engine.rs          # Pemindai direktori & komputasi hash SHA-256
│       ├── snapshot_builder.rs     # Eksekusi build, kompresi zip, & server preview
│       └── notifier.rs             # Handler pengiriman OS Toast Notification
├── BLUEPRINT.md                    # Dokumen cetak biru ini
└── package.json
```

---

## 5. Spesifikasi Teknis Modul Rust (`src-tauri/`)

### 5.1 Manajemen Dependensi & Optimasi Ukuran (`src-tauri/Cargo.toml`)

```toml
[package]
name = "codepulse-desktop"
version = "0.1.0"
description = "Zero-Git Collaborative Workspace & Native Desktop Monitor"
authors = ["Kyy - Propscode"]
edition = "2021"

[lib]
name = "codepulse_desktop_lib"
crate-type = ["staticlib", "cdylib", "rlib"]

[build-dependencies]
tauri-build = { version = "2.0", features = [] }

[dependencies]
tauri = { version = "2.0", features = ["tray-icon"] }
tauri-plugin-notification = "2.0"
tauri-plugin-dialog = "2.0"
tauri-plugin-fs = "2.0"
tauri-plugin-shell = "2.0"
tauri-plugin-updater = "2.0"
serde = { version = "1.0", features = ["derive"] }
serde_json = "1.0"
tokio = { version = "1", features = ["full"] }
walkdir = "2.5"
sha2 = "0.10"
hex = "0.4"
similar = "2.6"
zip = "2.2"
tiny_http = "0.12"

[profile.release]
panic = "abort"
codegen-units = 1
lto = true
opt-level = "s"
strip = true
```

### 5.2 Zero-Git File Scanner & SHA-256 Hasher (`src-tauri/src/diff_engine.rs`)

```rust
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use walkdir::{DirEntry, WalkDir};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FileManifestEntry {
    pub relative_path: String,
    pub hash: String,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct DiffSummary {
    pub added: Vec<String>,
    pub modified: Vec<String>,
    pub deleted: Vec<String>,
}

fn is_ignored(entry: &DirEntry) -> bool {
    let ignored_dirs = ["node_modules", ".git", ".next", "dist", "build", "target", ".vscode"];
    entry
        .file_name()
        .to_str()
        .map(|s| ignored_dirs.contains(&s))
        .unwrap_or(false)
}

pub fn scan_local_project(root_path: &str) -> Result<Vec<FileManifestEntry>, String> {
    let root = Path::new(root_path);
    if !root.exists() || !root.is_dir() {
        return Err("Direktori proyek tidak valid".to_string());
    }

    let mut manifest = Vec::new();

    for entry in WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| !is_ignored(e))
        .filter_map(|e| e.ok())
    {
        if entry.file_type().is_file() {
            let path = entry.path();
            if let Ok(bytes) = fs::read(path) {
                let mut hasher = Sha256::new();
                hasher.update(&bytes);
                let hash = hex::encode(hasher.finalize());

                if let Ok(rel_path) = path.strip_prefix(root) {
                    manifest.push(FileManifestEntry {
                        relative_path: rel_path.to_string_lossy().replace('\\', "/"),
                        hash,
                        size: bytes.len() as u64,
                    });
                }
            }
        }
    }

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

    DiffSummary {
        added,
        modified,
        deleted,
    }
}
```

### 5.3 System Tray & Background Window (`src-tauri/src/tray.rs`)

```rust
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Runtime,
};

pub fn setup_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let show_i = MenuItem::with_id(app, "show", "Buka CodePulse", true, None::<&str>)?;
    let status_i = MenuItem::with_id(app, "status", "Mode: Zero-Git Sync Aktif", false, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "Keluar Aplikasi", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&show_i, &status_i, &quit_i])?;

    let _tray = TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .menu(&menu)
        .tooltip("CodePulse Desktop — Collaborative Workspace")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app)?;

    Ok(())
}
```

### 5.4 Entry Point & IPC Registration (`src-tauri/src/lib.rs`)

```rust
mod diff_engine;
mod tray;

use diff_engine::{compare_manifests, scan_local_project, DiffSummary, FileManifestEntry};
use tauri::WindowEvent;

#[tauri::command]
fn scan_project_files(path: String) -> Result<Vec<FileManifestEntry>, String> {
    scan_local_project(&path)
}

#[tauri::command]
fn compute_project_diff(
    local: Vec<FileManifestEntry>,
    remote: Vec<FileManifestEntry>,
) -> DiffSummary {
    compare_manifests(local, remote)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            tray::setup_tray(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            scan_project_files,
            compute_project_diff
        ])
        .run(tauri::generate_context!())
        .expect("Gagal menjalankan CodePulse Desktop");
}
```

---

## 6. Perbandingan Posisi Sistem (Komparasi Platform)

Tabel berikut menjadi acuan posisi **CodePulse Desktop** dibandingkan platform konvensional untuk keperluan dokumentasi dan presentasi sidang:

| Kriteria | Trello | GitHub Projects | **CodePulse Desktop (Rust + Tauri)** |
| :--- | :---: | :---: | :---: |
| **Manajemen Tugas (Kanban)** | Ya | Ya | **Ya** |
| **Sinkronisasi Kode Tim** | Tidak | Wajib Git CLI & Akun GitHub | **Zero-Git (SHA-256 Diffing) & Git** |
| **Pratinjau Hasil Build Tim** | Tidak (Butuh Vercel/Netlify) | Tidak (Butuh CI/CD eksternal) | **In-App Team Snapshot Preview** |
| **Komunikasi & Screen-Share** | Tidak (Butuh Discord/Zoom) | Tidak | **Terintegrasi (WebRTC)** |
| **Notifikasi & Background** | Tab Browser | Tab Browser / Email | **System Tray & Native OS Toast** |
| **Konsumsi Memori (Idle)** | ~150–300 MB (Browser) | ~150–300 MB (Browser) | **~30–55 MB (Native Binary)** |

---

## 7. Strategi Distribusi & Go-Public

1. **Packaging Binary:** Menjalankan `npm run tauri build` menghasilkan *installer* ringan `.exe` (NSIS) dan `.msi` berukuran **6–10 MB**.
2. **Distribusi Publik:** File *installer* diunggah ke halaman rilis proyek dan ditautkan pada halaman *Landing Page* CodePulse di Vercel agar dapat diunduh oleh tim maupun penguji.
3. **Auto-Updater:** Menggunakan `tauri-plugin-updater` dengan tanda tangan digital ED25519 sehingga setiap pembaruan versi aplikasi dapat diunduh dan dipasang otomatis oleh klien.

---

## 8. Roadmap Implementasi & Pengujian (4 Minggu)

* **Minggu 1 (Wrapping & System Tray):** Instalasi *toolchain* Rust & Tauri v2, pembungkusan antarmuka React eksisting, implementasi *System Tray*, dan integrasi *Native OS Notification*.
* **Minggu 2 (Zero-Git Diffing Engine):** Implementasi `diff_engine.rs` (`walkdir` + `sha2`), integrasi dengan tabel *manifest* proyek di Supabase, serta pembuatan antarmuka 1-klik *Push/Pull Sync*.
* **Minggu 3 (In-App Team Snapshot Preview):** Implementasi modul kompilasi lokal (`npm run build`), kompresi arsip `.zip` ke Supabase Storage, dan penyajian pratinjau terisolasi di dalam jendela aplikasi.
* **Minggu 4 (Packaging & Pengujian Empiris):** Build *installer* produksi, pengujian instalasi bersih di perangkat Windows berbeda, serta pengukuran metrik performa (RAM, waktu *startup*, dan kecepatan pemindaian *hash* berkas) untuk data Bab 4 laporan Tugas Akhir.