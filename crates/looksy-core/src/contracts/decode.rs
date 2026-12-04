use serde::{Deserialize, Serialize};

use super::validation::ValidationError;

/// A single decode candidate. Presence does **not** imply commitment.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DecodeCandidateV1 {
    pub text: String,
    /// Higher is better. Scale is decoder-defined; compare within one result only.
    pub score: f64,
}

/// Geometry-aware decoder output.
///
/// Important: Looksy must **not** automatically commit text based solely on the
/// top candidate. Callers check `abstain` / `committed` and apply UX policy.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DecodeResultV1 {
    pub schema_version: u32,
    /// Ranked candidates (best first). May be empty when abstaining.
    pub candidates: Vec<DecodeCandidateV1>,
    /// Overall confidence in `[0, 1]`, if the decoder provides one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confidence: Option<f64>,
    /// When true, the decoder declines to suggest a commitment.
    pub abstain: bool,
    /// Optional human-readable abstention reason.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub abstain_reason: Option<String>,
    /// True only when the user or a higher-level policy has committed text.
    /// Decoders should emit `false`; commitment is a UX/system concern.
    #[serde(default)]
    pub committed: bool,
    /// Committed string when `committed` is true.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub committed_text: Option<String>,
}

impl DecodeResultV1 {
    pub fn validate(&self) -> Result<(), ValidationError> {
        if self.schema_version != 1 {
            return Err(ValidationError::new(
                "DecodeResultV1.schema_version must be 1",
            ));
        }
        if let Some(confidence) = self.confidence {
            if !confidence.is_finite() || !(0.0..=1.0).contains(&confidence) {
                return Err(ValidationError::new(
                    "confidence must be finite and in [0, 1]",
                ));
            }
        }
        for (idx, candidate) in self.candidates.iter().enumerate() {
            if candidate.text.is_empty() {
                return Err(ValidationError::new(format!(
                    "candidates[{idx}].text must be non-empty"
                )));
            }
            if !candidate.score.is_finite() {
                return Err(ValidationError::new(format!(
                    "candidates[{idx}].score must be finite"
                )));
            }
        }
        if self.abstain && self.committed {
            return Err(ValidationError::new(
                "cannot abstain and commit in the same result",
            ));
        }
        if self.committed {
            match &self.committed_text {
                Some(text) if !text.is_empty() => {}
                _ => {
                    return Err(ValidationError::new(
                        "committed_text required when committed is true",
                    ));
                }
            }
        }
        Ok(())
    }
}
