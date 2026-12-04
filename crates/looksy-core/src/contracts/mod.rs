//! Versioned JSON contracts shared with Python (`looksy_ml`).

mod decode;
mod gaze;
mod keyboard;
mod validation;

pub use decode::{DecodeCandidateV1, DecodeResultV1};
pub use gaze::{FixationInfoV1, GazeSampleV1, PositionalUncertaintyV1};
pub use keyboard::{CoordinateSystemV1, KeyDefV1, KeyboardLayoutV1};
pub use validation::ValidationError;
