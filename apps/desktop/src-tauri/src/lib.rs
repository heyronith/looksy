//! Looksy desktop shell — window management + core IPC.
//!
//! Platform adapters for caret detection and text injection are intentionally
//! absent in Task 01. Extend via new modules behind these command interfaces.

use looksy_core::{qwerty_us_v1, AppInfo, KeyboardLayoutV1};
use tauri::{AppHandle, Manager, WebviewWindow};

const KEYBOARD_LABEL: &str = "keyboard";

#[tauri::command]
fn get_app_info() -> AppInfo {
    let mut info = AppInfo::development();
    // Prefer the desktop package version when available.
    info.version = env!("CARGO_PKG_VERSION").to_string();
    info
}

#[tauri::command]
fn get_default_layout() -> KeyboardLayoutV1 {
    qwerty_us_v1()
}

/// Show the floating keyboard without forcing activation of the target OS app.
#[tauri::command]
fn show_keyboard_window(app: AppHandle) -> Result<(), String> {
    let window = keyboard_window(&app)?;
    // Show without an explicit focus steal; caret/focus policy lands in later tasks.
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

fn keyboard_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(KEYBOARD_LABEL)
        .ok_or_else(|| "keyboard window not found".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            get_default_layout,
            show_keyboard_window,
            hide_keyboard_window,
            toggle_keyboard_window,
            keyboard_window_visible,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Looksy");
}
