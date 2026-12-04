use thiserror::Error;

/// Contract validation failures.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum ValidationError {
    #[error("{0}")]
    Message(String),
}

impl ValidationError {
    pub fn new(message: impl Into<String>) -> Self {
        Self::Message(message.into())
    }
}
