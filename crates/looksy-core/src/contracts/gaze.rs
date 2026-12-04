use serde::{Deserialize, Serialize};

use super::validation::ValidationError;

/// Optional Gaussian-like positional uncertainty in normalized keyboard space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PositionalUncertaintyV1 {
    /// Standard deviation along x (normalized units).
    pub sigma_x: f64,
    /// Standard deviation along y (normalized units).
    pub sigma_y: f64,
}

impl PositionalUncertaintyV1 {
    pub fn validate(&self) -> Result<(), ValidationError> {
        if !self.sigma_x.is_finite() || self.sigma_x < 0.0 {
            return Err(ValidationError::new(
                "positional_uncertainty.sigma_x must be finite and >= 0",
            ));
        }
        if !self.sigma_y.is_finite() || self.sigma_y < 0.0 {
            return Err(ValidationError::new(
                "positional_uncertainty.sigma_y must be finite and >= 0",
            ));
        }
        Ok(())
    }
}

/// Optional fixation metadata for a gaze sample.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FixationInfoV1 {
    /// Whether the estimator considers this sample part of a fixation.
    pub is_fixation: bool,
    /// Estimated fixation duration in milliseconds, if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
}

/// A single gaze observation projected onto the keyboard plane.
///
/// Timing: `timestamp_ms` is milliseconds since an arbitrary monotonic origin
/// shared by a capture session (not necessarily Unix epoch). Missing optional
/// fields must be omitted or JSON `null` — consumers must not invent defaults
/// for uncertainty or fixation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GazeSampleV1 {
    /// Schema version discriminator. Must be `1` for this struct.
    pub schema_version: u32,
    /// Sample time in milliseconds (session clock).
    pub timestamp_ms: u64,
    /// Normalized keyboard x in `[0, 1]` (top-left origin).
    pub x: f64,
    /// Normalized keyboard y in `[0, 1]` (top-left origin).
    pub y: f64,
    /// Estimator confidence in `[0, 1]`.
    pub confidence: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uncertainty: Option<PositionalUncertaintyV1>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fixation: Option<FixationInfoV1>,
}

impl GazeSampleV1 {
    pub fn validate(&self) -> Result<(), ValidationError> {
        if self.schema_version != 1 {
            return Err(ValidationError::new(
                "GazeSampleV1.schema_version must be 1",
            ));
        }
        for (name, value) in [
            ("x", self.x),
            ("y", self.y),
            ("confidence", self.confidence),
        ] {
            if !value.is_finite() {
                return Err(ValidationError::new(format!(
                    "GazeSampleV1.{name} must be finite"
                )));
            }
        }
        if !(0.0..=1.0).contains(&self.x) {
            return Err(ValidationError::new("GazeSampleV1.x must be in [0, 1]"));
        }
        if !(0.0..=1.0).contains(&self.y) {
            return Err(ValidationError::new("GazeSampleV1.y must be in [0, 1]"));
        }
        if !(0.0..=1.0).contains(&self.confidence) {
            return Err(ValidationError::new(
                "GazeSampleV1.confidence must be in [0, 1]",
            ));
        }
        if let Some(uncertainty) = &self.uncertainty {
            uncertainty.validate()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_out_of_range_confidence() {
        let sample = GazeSampleV1 {
            schema_version: 1,
            timestamp_ms: 10,
            x: 0.5,
            y: 0.5,
            confidence: 1.5,
            uncertainty: None,
            fixation: None,
        };
        assert!(sample.validate().is_err());
    }
}
