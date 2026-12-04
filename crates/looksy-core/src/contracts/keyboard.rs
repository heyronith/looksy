use serde::{Deserialize, Serialize};

use super::validation::ValidationError;

/// Coordinate system declaration for a keyboard layout.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CoordinateSystemV1 {
    /// Must be `normalized_top_left` for v1 layouts shipped with Looksy.
    pub space: String,
    /// Inclusive lower bound for x/y (typically 0.0).
    pub min: f64,
    /// Inclusive upper bound for x/y (typically 1.0).
    pub max: f64,
}

impl CoordinateSystemV1 {
    pub fn normalized_top_left() -> Self {
        Self {
            space: "normalized_top_left".to_string(),
            min: 0.0,
            max: 1.0,
        }
    }

    pub fn validate(&self) -> Result<(), ValidationError> {
        if self.space != "normalized_top_left" {
            return Err(ValidationError::new(
                "coordinate_system.space must be 'normalized_top_left' for v1",
            ));
        }
        if !self.min.is_finite() || !self.max.is_finite() || self.min >= self.max {
            return Err(ValidationError::new(
                "coordinate_system min/max must be finite with min < max",
            ));
        }
        // Task 01 follow-up: v1 layouts are locked to the unit square so
        // geometry transforms stay unambiguous across Rust/TS/Python.
        if self.min != 0.0 || self.max != 1.0 {
            return Err(ValidationError::new(
                "coordinate_system for v1 must be [min=0.0, max=1.0]",
            ));
        }
        Ok(())
    }
}

/// A single key in a layout.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KeyDefV1 {
    /// Stable machine identifier (e.g. `key_q`).
    pub id: String,
    /// Human-visible label.
    pub label: String,
    /// Normalized center x.
    pub x: f64,
    /// Normalized center y.
    pub y: f64,
    /// Normalized width.
    pub width: f64,
    /// Normalized height.
    pub height: f64,
}

impl KeyDefV1 {
    pub fn validate(&self, coord: &CoordinateSystemV1) -> Result<(), ValidationError> {
        if self.id.is_empty() {
            return Err(ValidationError::new("key.id must be non-empty"));
        }
        for (name, value) in [
            ("x", self.x),
            ("y", self.y),
            ("width", self.width),
            ("height", self.height),
        ] {
            if !value.is_finite() {
                return Err(ValidationError::new(format!(
                    "key.{} must be finite for {}",
                    name, self.id
                )));
            }
        }
        if self.width <= 0.0 || self.height <= 0.0 {
            return Err(ValidationError::new(format!(
                "key {} width/height must be > 0",
                self.id
            )));
        }
        let half_w = self.width / 2.0;
        let half_h = self.height / 2.0;
        if self.x - half_w < coord.min || self.x + half_w > coord.max {
            return Err(ValidationError::new(format!(
                "key {} extends outside x bounds",
                self.id
            )));
        }
        if self.y - half_h < coord.min || self.y + half_h > coord.max {
            return Err(ValidationError::new(format!(
                "key {} extends outside y bounds",
                self.id
            )));
        }
        Ok(())
    }
}

/// Versioned keyboard geometry contract.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KeyboardLayoutV1 {
    pub schema_version: u32,
    /// Stable layout id (e.g. `qwerty_us`).
    pub layout_id: String,
    /// Layout revision independent of schema_version.
    pub layout_version: u32,
    pub coordinate_system: CoordinateSystemV1,
    pub keys: Vec<KeyDefV1>,
}

impl KeyboardLayoutV1 {
    pub fn validate(&self) -> Result<(), ValidationError> {
        if self.schema_version != 1 {
            return Err(ValidationError::new(
                "KeyboardLayoutV1.schema_version must be 1",
            ));
        }
        if self.layout_id.is_empty() {
            return Err(ValidationError::new("layout_id must be non-empty"));
        }
        self.coordinate_system.validate()?;
        if self.keys.is_empty() {
            return Err(ValidationError::new("keys must not be empty"));
        }
        let mut seen = std::collections::HashSet::new();
        for key in &self.keys {
            if !seen.insert(key.id.clone()) {
                return Err(ValidationError::new(format!(
                    "duplicate key id: {}",
                    key.id
                )));
            }
            key.validate(&self.coordinate_system)?;
        }
        Ok(())
    }
}
