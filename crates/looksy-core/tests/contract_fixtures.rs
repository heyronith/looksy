//! Compatibility tests: Rust structs <-> shared JSON fixtures.

use std::fs;
use std::path::PathBuf;

use looksy_core::{DecodeResultV1, GazeSampleV1, KeyboardLayoutV1};

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/contracts/v1")
}

fn read_fixture(name: &str) -> String {
    let path = fixtures_dir().join(name);
    fs::read_to_string(&path)
        .unwrap_or_else(|err| panic!("failed to read {}: {err}", path.display()))
}

#[test]
fn gaze_sample_fixture_roundtrip() {
    let raw = read_fixture("gaze_sample_v1.json");
    let sample: GazeSampleV1 = serde_json::from_str(&raw).expect("deserialize GazeSampleV1");
    sample.validate().expect("validate GazeSampleV1");
    let encoded = serde_json::to_value(&sample).expect("serialize");
    let original: serde_json::Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(encoded["schema_version"], original["schema_version"]);
    assert_eq!(encoded["x"], original["x"]);
    assert_eq!(encoded["y"], original["y"]);
    assert_eq!(encoded["confidence"], original["confidence"]);
}

#[test]
fn gaze_overshoot_fixture_validates() {
    let raw = read_fixture("gaze_sample_overshoot_v1.json");
    let sample: GazeSampleV1 = serde_json::from_str(&raw).expect("deserialize overshoot");
    sample.validate().expect("overshoot gaze validates");
    assert!(sample.x < 0.0);
    assert!(sample.y > 1.0);
}

#[test]
fn keyboard_layout_fixture_roundtrip() {
    let raw = read_fixture("keyboard_layout_v1.json");
    let layout: KeyboardLayoutV1 =
        serde_json::from_str(&raw).expect("deserialize KeyboardLayoutV1");
    layout.validate().expect("validate KeyboardLayoutV1");
    assert_eq!(layout.layout_id, "qwerty_us");
    assert_eq!(layout.coordinate_system.space, "normalized_top_left");
    assert!(!layout.keys.is_empty());
}

#[test]
fn canonical_qwerty_fixture_matches_api() {
    let raw = read_fixture("qwerty_us_layout_v1.json");
    let from_file: KeyboardLayoutV1 =
        serde_json::from_str(&raw).expect("deserialize canonical qwerty");
    from_file.validate().expect("canonical qwerty validates");
    let from_api = looksy_core::qwerty_us_v1();
    assert_eq!(from_file, from_api);
    for key in &from_api.keys {
        let (left, top, w, h) = looksy_core::key_css_box(key.x, key.y, key.width, key.height);
        let center_x = left / 100.0 + (w / 100.0) / 2.0;
        let center_y = top / 100.0 + (h / 100.0) / 2.0;
        assert!((center_x - key.x).abs() < 1e-9);
        assert!((center_y - key.y).abs() < 1e-9);
    }
}

#[test]
fn decode_result_fixture_roundtrip() {
    let raw = read_fixture("decode_result_v1.json");
    let result: DecodeResultV1 = serde_json::from_str(&raw).expect("deserialize DecodeResultV1");
    result.validate().expect("validate DecodeResultV1");
    assert!(!result.committed);
    assert!(!result.candidates.is_empty());
}

#[test]
fn decode_abstain_fixture_validates() {
    let raw = read_fixture("decode_result_abstain_v1.json");
    let result: DecodeResultV1 = serde_json::from_str(&raw).expect("deserialize abstain result");
    result.validate().expect("validate abstain result");
    assert!(result.abstain);
    assert!(!result.committed);
}
