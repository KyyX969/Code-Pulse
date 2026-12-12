use tauri::{AppHandle, Runtime};
use tauri_plugin_notification::NotificationExt;

pub fn show_os_notification<R: Runtime>(
    app: &AppHandle<R>,
    title: &str,
    body: &str,
) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| format!("Gagal menampilkan notifikasi OS: {e}"))
}

