//! Keyboard layout helpers and app introspection types.

use serde::{Deserialize, Serialize};

use crate::contracts::{CoordinateSystemV1, KeyDefV1, KeyboardLayoutV1};

/// Application metadata returned to the UI over Tauri IPC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub core_version: String,
    pub mode: String,
    pub offline_runtime: bool,
}

impl AppInfo {
    pub fn development() -> Self {
        Self {
            name: "Looksy".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            core_version: crate::LOOKSY_CORE_VERSION.to_string(),
            mode: "development/demo".to_string(),
            offline_runtime: true,
        }
    }
}

fn key(id: &str, label: &str, x: f64, y: f64, width: f64, height: f64) -> KeyDefV1 {
    KeyDefV1 {
        id: id.to_string(),
        label: label.to_string(),
        x,
        y,
        width,
        height,
    }
}

fn key_id(label: &str) -> String {
    let slug = match label {
        ";" => "semicolon",
        "," => "comma",
        "." => "period",
        "/" => "slash",
        other => other,
    };
    format!("key_{}", slug.to_lowercase())
}

/// Compact US QWERTY layout in normalized top-left coordinates.
///
/// Geometry is approximate and intended for UI + contract tests, not final
/// production calibration.
pub fn qwerty_us_v1() -> KeyboardLayoutV1 {
    let rows: [[&str; 10]; 3] = [
        ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
        ["A", "S", "D", "F", "G", "H", "J", "K", "L", ";"],
        ["Z", "X", "C", "V", "B", "N", "M", ",", ".", "/"],
    ];
    let key_w = 0.07;
    let key_h = 0.14;
    let mut keys = Vec::new();

    for (row_idx, row) in rows.iter().enumerate() {
        let y = 0.16 + row_idx as f64 * 0.22;
        let x_offset = match row_idx {
            1 => 0.035,
            2 => 0.07,
            _ => 0.0,
        };
        for (col_idx, label) in row.iter().enumerate() {
            // Centers stay far enough from edges that half-width fits in [0, 1].
            let x = 0.085 + x_offset + col_idx as f64 * 0.086;
            let id = key_id(label);
            keys.push(key(&id, label, x, y, key_w, key_h));
        }
    }

    // Space bar
    keys.push(key("key_space", "␣", 0.5, 0.88, 0.4, 0.12));

    KeyboardLayoutV1 {
        schema_version: 1,
        layout_id: "qwerty_us".to_string(),
        layout_version: 1,
        coordinate_system: CoordinateSystemV1::normalized_top_left(),
        keys,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qwerty_layout_validates() {
        let layout = qwerty_us_v1();
        layout.validate().expect("qwerty layout should validate");
        assert!(layout.keys.len() > 20);
    }
}
