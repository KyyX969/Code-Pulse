use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Runtime,
};

pub fn show_and_focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn setup_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let show_i = MenuItem::with_id(app, "show", "Buka CodePulse", true, None::<&str>)?;
    let hide_i = MenuItem::with_id(
        app,
        "hide",
        "Sembunyikan ke Tray (Latar Belakang)",
        true,
        None::<&str>,
    )?;
    let fullscreen_i = MenuItem::with_id(
        app,
        "toggle_fullscreen",
        "Layar Penuh / Mode Jendela (F11)",
        true,
        None::<&str>,
    )?;
    let reload_i = MenuItem::with_id(
        app,
        "reload_ui",
        "Muat Ulang UI (Terapkan OTA)",
        true,
        None::<&str>,
    )?;
    let quit_i = MenuItem::with_id(app, "quit", "Keluar Aplikasi", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&show_i, &hide_i, &fullscreen_i, &reload_i, &quit_i])?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("CodePulse Desktop — Collaborative Workspace")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                show_and_focus_main_window(app);
            }
            "hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "toggle_fullscreen" => {
                if let Some(window) = app.get_webview_window("main") {
                    if let Ok(is_fs) = window.is_fullscreen() {
                        let _ = window.set_fullscreen(!is_fs);
                    }
                    show_and_focus_main_window(app);
                }
            }
            "reload_ui" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval("window.location.reload()");
                    show_and_focus_main_window(app);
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
                show_and_focus_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    let _tray = builder.build(app)?;
    Ok(())
}

