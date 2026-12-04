//! Keyboard layout helpers and app introspection types.
//!
//! Canonical US QWERTY geometry lives in
//! `fixtures/contracts/v1/qwerty_us_layout_v1.json` and is embedded here so
//! Rust, Python, and TypeScript share one versioned source.

use serde::{Deserialize, Serialize};

use crate::contracts::KeyboardLayoutV1;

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

/// Canonical fixture bytes for the US QWERTY v1 layout.
pub const QWERTY_US_LAYOUT_V1_JSON: &str =
    include_str!("../../../fixtures/contracts/v1/qwerty_us_layout_v1.json");

/// Load the canonical US QWERTY layout (schema v1) from the shared fixture.
///
/// Geometry is approximate and intended for UI + contract tests, not final
/// production calibration. Do not regenerate a divergent copy in TypeScript.
pub fn qwerty_us_v1() -> KeyboardLayoutV1 {
    let layout: KeyboardLayoutV1 = serde_json::from_str(QWERTY_US_LAYOUT_V1_JSON)
        .expect("canonical qwerty_us_layout_v1.json must deserialize");
    layout
        .validate()
        .expect("canonical qwerty_us_layout_v1.json must validate");
    layout
}

/// Map a normalized keyboard-plane point into CSS percentage box geometry.
///
/// `x`/`y` are key centers; `width`/`height` are normalized extents. The
/// keyboard plane container is the reference (0–100% of its content box).
/// Screen mapping: `pixel = origin + normalized * plane_size_px` (top-left
/// origin, y downward). Out-of-plane gaze samples are allowed; keys are not.
pub fn key_css_box(x: f64, y: f64, width: f64, height: f64) -> (f64, f64, f64, f64) {
    let left = (x - width / 2.0) * 100.0;
    let top = (y - height / 2.0) * 100.0;
    let w = width * 100.0;
    let h = height * 100.0;
    (left, top, w, h)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contracts::KeyDefV1;

    #[test]
    fn qwerty_layout_validates_and_matches_fixture_bytes() {
        let layout = qwerty_us_v1();
        assert_eq!(layout.layout_id, "qwerty_us");
        assert_eq!(layout.schema_version, 1);
        assert!(layout.keys.len() > 20);
        assert!(layout.coordinate_system.space == "normalized_top_left");

        let roundtrip: KeyboardLayoutV1 =
            serde_json::from_str(QWERTY_US_LAYOUT_V1_JSON).expect("fixture parse");
        assert_eq!(layout, roundtrip);
    }

    #[test]
    fn key_css_box_uses_centers_and_dimensions() {
        let (left, top, w, h) = key_css_box(0.5, 0.5, 0.2, 0.1);
        assert!((left - 40.0).abs() < 1e-9);
        assert!((top - 45.0).abs() < 1e-9);
        assert!((w - 20.0).abs() < 1e-9);
        assert!((h - 10.0).abs() < 1e-9);
    }

    #[test]
    fn every_key_center_matches_css_midpoint() {
        let layout = qwerty_us_v1();
        for key in &layout.keys {
            assert_key_geometry(key);
        }
    }

    fn assert_key_geometry(key: &KeyDefV1) {
        let (left, top, w, h) = key_css_box(key.x, key.y, key.width, key.height);
        let center_x = left / 100.0 + (w / 100.0) / 2.0;
        let center_y = top / 100.0 + (h / 100.0) / 2.0;
        assert!(
            (center_x - key.x).abs() < 1e-9,
            "key {} center x mismatch",
            key.id
        );
        assert!(
            (center_y - key.y).abs() < 1e-9,
            "key {} center y mismatch",
            key.id
        );
        assert!((w / 100.0 - key.width).abs() < 1e-9);
        assert!((h / 100.0 - key.height).abs() < 1e-9);
    }
}
