//! Looksy desktop shell — window management, camera permission policy, core IPC.
//!
//! Camera permission is granted only to the trusted **main** Settings webview.
//! The floating keyboard webview is denied camera (and all other media) by default.
//! Diagnostics file export is also Settings-only (capability + command label guard).

mod diagnostics_export;
mod keyboard_calibration;

use looksy_core::{qwerty_us_v1, AppInfo, KeyboardLayoutV1};
use tauri::{
    webview::{PermissionKind, PermissionResponse},
    AppHandle, Manager, WebviewUrl, WebviewWindowBuilder,
};

const KEYBOARD_LABEL: &str = "keyboard";
const MAIN_LABEL: &str = "main";

#[tauri::command]
fn get_app_info() -> AppInfo {
    let mut info = AppInfo::development();
    info.version = env!("CARGO_PKG_VERSION").to_string();
    info
}

#[tauri::command]
fn get_default_layout() -> KeyboardLayoutV1 {
    qwerty_us_v1()
}

#[tauri::command]
fn show_keyboard_window(app: AppHandle) -> Result<(), String> {
    let window = keyboard_window(&app)?;
    window.show().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn hide_keyboard_window(app: AppHandle) -> Result<(), String> {
    let window = keyboard_window(&app)?;
    window.hide().map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_keyboard_window(app: AppHandle) -> Result<bool, String> {
    let window = keyboard_window(&app)?;
    let visible = window.is_visible().map_err(|e| e.to_string())?;
    if visible {
        window.hide().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.show().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn keyboard_window_visible(app: AppHandle) -> Result<bool, String> {
    let window = keyboard_window(&app)?;
    window.is_visible().map_err(|e| e.to_string())
}

fn keyboard_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window(KEYBOARD_LABEL)
        .ok_or_else(|| "keyboard window not found".to_string())
}

/// Allow camera only for the Settings (`main`) webview label.
///
/// Platform notes:
/// - Handlers are registered per-window at creation; keyboard uses a deny-all handler.
/// - `webview.label()` is an additional guard if a request is routed unexpectedly.
/// - This is **not** a full URL/origin ACL: Tauri loads the trusted app bundle.
///   Untrusted remote navigation is not enabled. If a future task allows external
///   URLs, add explicit origin checks before granting Camera.
fn main_camera_permission(webview: tauri::Webview, kind: PermissionKind) -> PermissionResponse {
    if webview.label() != MAIN_LABEL {
        return PermissionResponse::Deny;
    }
    match kind {
        PermissionKind::Camera => PermissionResponse::Allow,
        _ => PermissionResponse::Deny,
    }
}

fn deny_all_media_permission(
    _webview: tauri::Webview,
    _kind: PermissionKind,
) -> PermissionResponse {
    PermissionResponse::Deny
}

fn create_windows(app: &AppHandle) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, MAIN_LABEL, WebviewUrl::App("index.html".into()))
        .title("Looksy")
        .inner_size(1040.0, 820.0)
        .min_inner_size(780.0, 640.0)
        .resizable(true)
        .focused(true)
        .visible(true)
        .on_permission_request(main_camera_permission)
        .build()?;

    WebviewWindowBuilder::new(
        app,
        KEYBOARD_LABEL,
        WebviewUrl::App("index.html#/keyboard".into()),
    )
    .title("Looksy Keyboard")
    .inner_size(780.0, 300.0)
    .min_inner_size(480.0, 220.0)
    .resizable(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    // Floating keyboard must not receive camera (or other media) permission.
    .on_permission_request(deny_all_media_permission)
    .build()?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            create_windows(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            get_default_layout,
            show_keyboard_window,
            hide_keyboard_window,
            toggle_keyboard_window,
            keyboard_window_visible,
            diagnostics_export::save_diagnostics_json,
            keyboard_calibration::save_keyboard_calibration_json,
            keyboard_calibration::load_keyboard_calibration_json,
            keyboard_calibration::delete_keyboard_calibration_json,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Looksy");
}
