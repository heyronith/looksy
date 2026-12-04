//! Native diagnostics JSON export (Settings window only).
//!
//! Uses Tauri's dialog plugin for a macOS Save panel, then writes bytes with
//! narrowly scoped Rust filesystem access. The floating keyboard webview cannot
//! invoke this command (capability + label guard).

use serde_json::Value;
use std::path::PathBuf;
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FilePath};

const MAIN_LABEL: &str = "main";

/// Forbidden sample-level / biometric keys that must never appear in exports.
const FORBIDDEN_KEYS: &[&str] = &[
    "predictions",
    "face_landmarks",
    "left_eye",
    "right_eye",
    "left_iris",
    "right_iris",
    "vector",
];

/// Reject payloads that are not aggregate-only diagnostic JSON.
pub fn validate_aggregate_export(contents: &str) -> Result<(), String> {
    let value: Value = serde_json::from_str(contents)
        .map_err(|e| format!("Export payload is not valid JSON: {e}"))?;

    if let Some(privacy) = value.get("privacy") {
        if privacy.get("includes_video") == Some(&Value::Bool(true))
            || privacy.get("includes_raw_landmarks") == Some(&Value::Bool(true))
            || privacy.get("includes_feature_vectors") == Some(&Value::Bool(true))
            || privacy.get("includes_sample_predictions") == Some(&Value::Bool(true))
        {
            return Err(
                "Refusing export: privacy flags claim sample-level or biometric data.".into(),
            );
        }
    }

    reject_forbidden_keys(&value, "")?;
    Ok(())
}

fn reject_forbidden_keys(value: &Value, path: &str) -> Result<(), String> {
    match value {
        Value::Object(map) => {
            for (key, child) in map {
                let next = if path.is_empty() {
                    key.clone()
                } else {
                    format!("{path}.{key}")
                };
                if FORBIDDEN_KEYS.contains(&key.as_str()) {
                    return Err(format!(
                        "Refusing export: sample-level field `{next}` is not allowed in diagnostics JSON."
                    ));
                }
                reject_forbidden_keys(child, &next)?;
            }
        }
        Value::Array(items) => {
            for (i, child) in items.iter().enumerate() {
                reject_forbidden_keys(child, &format!("{path}[{i}]"))?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn path_buf_from_dialog(file: FilePath) -> Result<PathBuf, String> {
    file.into_path()
        .map_err(|e| format!("Could not resolve save path: {e}"))
}

/// Show a native Save dialog and write aggregate diagnostics JSON.
///
/// Returns `Ok(None)` when the user cancels. Success returns the written path.
#[tauri::command]
pub async fn save_diagnostics_json(
    app: AppHandle,
    window: WebviewWindow,
    contents: String,
    default_filename: String,
) -> Result<Option<String>, String> {
    if window.label() != MAIN_LABEL {
        return Err(
            "Diagnostics export is only available from the trusted Settings window.".into(),
        );
    }

    validate_aggregate_export(&contents)?;

    let filename = if default_filename.trim().is_empty() {
        "looksy-calibration-diagnostics.json".to_string()
    } else {
        default_filename
    };

    let app_for_dialog = app.clone();
    let filename_for_dialog = filename.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app_for_dialog
            .dialog()
            .file()
            .set_title("Export Looksy diagnostics")
            .set_file_name(&filename_for_dialog)
            .add_filter("JSON", &["json"])
            .blocking_save_file()
    })
    .await
    .map_err(|e| format!("Save dialog failed: {e}"))?;

    let Some(file) = picked else {
        return Ok(None);
    };

    let path = path_buf_from_dialog(file)?;
    std::fs::write(&path, contents.as_bytes()).map_err(|e| {
        format!(
            "Could not write diagnostics file to {}: {e}",
            path.display()
        )
    })?;

    Ok(Some(path.display().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_aggregate_export_without_predictions() {
        let json = r#"{
          "schema_version": 1,
          "privacy": {
            "includes_video": false,
            "includes_raw_landmarks": false,
            "includes_feature_vectors": false,
            "includes_sample_predictions": false
          },
          "diagnostics": {
            "perTarget": [{ "targetId": "val-1", "n": 2, "medianErrorPx": 10.0 }]
          }
        }"#;
        assert!(validate_aggregate_export(json).is_ok());
    }

    #[test]
    fn rejects_sample_predictions_field() {
        let json = r#"{
          "privacy": {
            "includes_video": false,
            "includes_raw_landmarks": false,
            "includes_feature_vectors": false,
            "includes_sample_predictions": false
          },
          "diagnostics": {
            "perTarget": [{ "predictions": [{ "x": 0.1, "y": 0.2 }] }]
          }
        }"#;
        let err = validate_aggregate_export(json).unwrap_err();
        assert!(err.contains("predictions"));
    }

    #[test]
    fn rejects_privacy_flag_claiming_predictions() {
        let json = r#"{
          "privacy": { "includes_sample_predictions": true },
          "diagnostics": { "perTarget": [] }
        }"#;
        assert!(validate_aggregate_export(json).is_err());
    }

    #[test]
    fn writes_validated_aggregate_json_to_disk_on_mac() {
        let json = r#"{
          "schema_version": 1,
          "exported_at_ms": 1,
          "privacy": {
            "includes_video": false,
            "includes_raw_landmarks": false,
            "includes_feature_vectors": false,
            "includes_sample_predictions": false,
            "note": "aggregate only"
          },
          "accuracy": null,
          "diagnostics": {
            "fitConfig": { "basisKind": "polynomial", "ridgeLambda": 0.08 },
            "perTarget": [{ "targetId": "val-1", "n": 2, "medianErrorPx": 128.2 }]
          }
        }"#;
        validate_aggregate_export(json).expect("aggregate payload");
        let dir = std::env::temp_dir().join("looksy-diagnostics-export-test");
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("runA-poly-lambda0.08-smoke.json");
        std::fs::write(&path, json.as_bytes()).expect("write");
        let roundtrip = std::fs::read_to_string(&path).expect("read");
        assert!(!roundtrip.contains("\"predictions\""));
        assert!(roundtrip.contains("\"includes_sample_predictions\": false"));
        let _ = std::fs::remove_file(&path);
    }
}
