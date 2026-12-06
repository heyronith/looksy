//! Persist eye-swipe wet_refit coefficients in app-data (Task 05.3i).
//! Aggregate only — no frames, patches, or landmarks.

use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const FILENAME: &str = "keyboard_calibration_v1.json";

fn calibration_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create app data dir: {e}"))?;
    Ok(dir.join(FILENAME))
}

#[tauri::command]
pub fn save_keyboard_calibration_json(app: AppHandle, contents: String) -> Result<(), String> {
    let path = calibration_path(&app)?;
    fs::write(&path, contents).map_err(|e| format!("write {path:?}: {e}"))
}

#[tauri::command]
pub fn load_keyboard_calibration_json(app: AppHandle) -> Result<Option<String>, String> {
    let path = calibration_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("read {path:?}: {e}"))?;
    Ok(Some(raw))
}

#[tauri::command]
pub fn delete_keyboard_calibration_json(app: AppHandle) -> Result<(), String> {
    let path = calibration_path(&app)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("delete {path:?}: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn filename_is_aggregate_only() {
        assert!(FILENAME.contains("keyboard_calibration"));
        assert!(!FILENAME.contains("landmark"));
    }

    #[test]
    fn write_read_delete_roundtrip_on_temp() {
        let dir = env::temp_dir().join("looksy-kbd-calib-test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILENAME);
        let payload = r#"{"schemaVersion":1,"wetRefitMatrix":[1,0,0,0,1,0]}"#;
        fs::write(&path, payload).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), payload);
        fs::remove_file(&path).unwrap();
        assert!(!path.exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
