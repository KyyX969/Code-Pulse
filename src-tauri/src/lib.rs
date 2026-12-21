mod diff_engine;
mod notifier;
mod ota_updater;
mod snapshot_builder;
mod tray;

use diff_engine::{
    apply_remote_snapshot, compare_manifests, compute_text_diff, read_local_files_content,
    scan_local_project, ApplySnapshotResult, DiffSummary, FileManifestEntry, SyncFilePayload,
};
use ota_updater::{
    check_and_install_update, clear_ota_cache, get_status, init_ota_state, intercept_web_resource,
    OtaCheckResult, OtaState, OtaStatusInfo,
};
use serde::Serialize;
use snapshot_builder::{
    build_and_zip_snapshot, clear_active_preview, extract_and_serve_preview, BuiltSnapshotResult,
    PreviewServerInfo, PreviewServerState,
};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State, WebviewWindowBuilder, WindowEvent};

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

#[tauri::command]
fn get_ota_status(state: State<'_, OtaState>) -> OtaStatusInfo {
    get_status(&state)
}

#[tauri::command]
async fn check_ota_update(
    state: State<'_, OtaState>,
    base_url: Option<String>,
) -> Result<OtaCheckResult, String> {
    check_and_install_update(&state, base_url).await
}

#[tauri::command]
fn clear_ota_cache_cmd(state: State<'_, OtaState>) -> Result<OtaStatusInfo, String> {
    clear_ota_cache(&state)
}

#[tauri::command]
fn restart_desktop_app(app: AppHandle) {
    app.restart();
}

#[tauri::command]
fn quit_desktop_app(app: AppHandle, state: State<'_, PreviewServerState>) {
    clear_active_preview(&state);
    app.exit(0);
}

fn log_startup_issue(app: Option<&AppHandle>, message: &str) {
    let base_dir = app
        .and_then(|a| a.path().app_local_data_dir().ok())
        .or_else(|| {
            std::env::var_os("LOCALAPPDATA")
                .map(|p| PathBuf::from(p).join("com.propscode.codepulse"))
        })
        .unwrap_or_else(std::env::temp_dir);
    let _ = std::fs::create_dir_all(&base_dir);
    let log_path = base_dir.join("startup.log");
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(file, "{message}");
    }
}

#[cfg(windows)]
fn show_fatal_error_dialog(title: &str, message: &str) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: isize, text: *const u16, caption: *const u16, utype: u32) -> i32;
    }

    let wide_text: Vec<u16> = OsStr::new(message).encode_wide().chain(Some(0)).collect();
    let wide_title: Vec<u16> = OsStr::new(title).encode_wide().chain(Some(0)).collect();
    unsafe {
        MessageBoxW(0, wide_text.as_ptr(), wide_title.as_ptr(), 0x10);
    }
}

#[cfg(not(windows))]
fn show_fatal_error_dialog(title: &str, message: &str) {
    eprintln!("{title}: {message}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let run_result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_and_focus_main_window(app);
        }))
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

            let ota_state = init_ota_state(app.handle());
            let active_for_protocol = ota_state.active.clone();
            app.manage(ota_state);

            // Create main window with OTA resource interceptor and fallback recovery directory
            if let Some(win_cfg) = app.config().app.windows.first().cloned() {
                let primary_active = active_for_protocol.clone();
                let builder = WebviewWindowBuilder::from_config(app.handle(), &win_cfg)?
                    .on_web_resource_request(move |req, res| {
                        intercept_web_resource(&primary_active, req, res);
                    });

                if let Err(primary_err) = builder.build() {
                    log_startup_issue(
                        Some(app.handle()),
                        &format!("Primary WebView2 build failed, trying recovery directory: {primary_err}"),
                    );

                    if let Some(stale_window) = app.get_webview_window(&win_cfg.label) {
                        let _ = stale_window.destroy();
                    }

                    let recovery_dir = app
                        .path()
                        .app_local_data_dir()
                        .unwrap_or_else(|_| std::env::temp_dir().join("com.propscode.codepulse"))
                        .join("EBWebView-Recovery");
                    let _ = std::fs::create_dir_all(&recovery_dir);

                    let fallback_active = active_for_protocol;
                    let fallback_builder =
                        WebviewWindowBuilder::from_config(app.handle(), &win_cfg)?
                            .data_directory(recovery_dir)
                            .on_web_resource_request(move |req, res| {
                                intercept_web_resource(&fallback_active, req, res);
                            });

                    fallback_builder.build()?;
                }
            }

            if let Err(tray_err) = tray::setup_tray(app.handle()) {
                log_startup_issue(
                    Some(app.handle()),
                    &format!("Tray setup failed (continuing without tray): {tray_err}"),
                );
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { .. } = event {
                let app = window.app_handle();
                let preview_state = app.state::<PreviewServerState>();
                clear_active_preview(&preview_state);
                app.exit(0);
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
            get_desktop_info,
            get_ota_status,
            check_ota_update,
            clear_ota_cache_cmd,
            restart_desktop_app,
            quit_desktop_app
        ])
        .run(tauri::generate_context!());

    if let Err(err) = run_result {
        let msg = format!(
            "Gagal menjalankan CodePulse Desktop: {err}\n\nJika masalah berlanjut, tutup sisa proses codepulse-desktop di Task Manager lalu buka kembali aplikasi."
        );
        log_startup_issue(None, &msg);
        show_fatal_error_dialog("CodePulse Desktop Error", &msg);
    }
}
