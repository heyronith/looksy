//! Looksy shared core: versioned contracts, validation, and keyboard helpers.
//!
//! Coordinate convention (keyboard plane):
//! - Origin: top-left of the active keyboard bounds
//! - Axes: `x` rightward, `y` downward
//! - Layout keys stay inside the declared coordinate system (typically `[0, 1]`)
//! - Gaze samples may leave that unit square (overshoot / drift); never clamped

pub mod contracts;
pub mod layout;

pub use contracts::{
    CoordinateSystemV1, DecodeCandidateV1, DecodeResultV1, FixationInfoV1, GazeSampleV1, KeyDefV1,
    KeyboardLayoutV1, PositionalUncertaintyV1, ValidationError,
};
pub use layout::{key_css_box, qwerty_us_v1, AppInfo, QWERTY_US_LAYOUT_V1_JSON};

/// Crate version string for desktop/app introspection.
pub const LOOKSY_CORE_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Serialize a contract value to JSON text (shared with Python fixtures).
pub fn to_json_string<T: serde::Serialize>(value: &T) -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(value)
}

/// Deserialize a contract value from JSON text.
pub fn from_json_str<'a, T: serde::Deserialize<'a>>(raw: &'a str) -> Result<T, serde_json::Error> {
    serde_json::from_str(raw)
}
