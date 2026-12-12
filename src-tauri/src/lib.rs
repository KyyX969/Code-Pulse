mod diff_engine;
mod notifier;
mod snapshot_builder;
mod tray;

use diff_engine::{
    apply_remote_snapshot, compare_manifests, compute_text_diff, read_local_files_content,
    scan_local_project, ApplySnapshotResult, DiffSummary, FileManifestEntry, SyncFilePayload,
};
use serde::Serialize;
use snapshot_builder::{
    build_and_zip_snapshot, clear_active_preview, extract_and_serve_preview, BuiltSnapshotResult,
    PreviewServerInfo, PreviewServerState,
};
use tauri::{AppHandle, State, WindowEvent};

#[derive(Serialize)]
struct DesktopRuntimeInfo {
    platform: &'static str,
    arch: &'static str,
    app_version: &'static str,
    tray_enabled: bool,
    cache_dir: String,
}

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

#[tauri::command]
fn read_local_files_content_cmd(
    root_path: String,
    relative_paths: Vec<String>,
) -> Result<Vec<SyncFilePayload>, String> {
    read_local_files_content(&root_path, relative_paths)
}

#[tauri::command]
fn compute_line_diff(old_text: String, new_text: String, file_path: String) -> String {
    compute_text_diff(&old_text, &new_text, &file_path)
}

#[tauri::command]
fn apply_remote_snapshot_cmd(
    root_path: String,
    files: Vec<SyncFilePayload>,
    deleted_paths: Vec<String>,
) -> Result<ApplySnapshotResult, String> {
    apply_remote_snapshot(&root_path, files, deleted_paths)
}

#[tauri::command]
async fn build_team_preview(
    root_path: String,
    build_command: Option<String>,
    output_dir: Option<String>,
) -> Result<BuiltSnapshotResult, String> {
    tokio::task::spawn_blocking(move || build_and_zip_snapshot(&root_path, build_command, output_dir))
        .await
        .map_err(|e| format!("Task build terganggu: {e}"))?
}

#[tauri::command]
async fn start_local_preview(
    state: State<'_, PreviewServerState>,
    preview_id: String,
    zip_base64: String,
) -> Result<PreviewServerInfo, String> {
    extract_and_serve_preview(&state, &preview_id, &zip_base64)
}

#[tauri::command]
fn stop_local_preview(state: State<'_, PreviewServerState>) {
    clear_active_preview(&state);
}

#[tauri::command]
fn send_native_toast(app: AppHandle, title: String, body: String) -> Result<(), String> {
    notifier::show_os_notification(&app, &title, &body)
}

#[tauri::command]
fn get_desktop_info() -> DesktopRuntimeInfo {
    let cache_dir = std::env::temp_dir()
        .join("codepulse-desktop-previews")
        .to_string_lossy()
        .to_string();
    DesktopRuntimeInfo {
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        app_version: env!("CARGO_PKG_VERSION"),
        tray_enabled: true,
        cache_dir,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PreviewServerState::default())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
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
            compute_project_diff,
            read_local_files_content_cmd,
            compute_line_diff,
            apply_remote_snapshot_cmd,
            build_team_preview,
            start_local_preview,
            stop_local_preview,
            send_native_toast,
            get_desktop_info
        ])
        .run(tauri::generate_context!())
        .expect("Gagal menjalankan CodePulse Desktop");
}
