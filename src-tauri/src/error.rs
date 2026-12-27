use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// The pasted code or a request from the UI is not usable.
    Input,
    /// The trade site asked us to slow down.
    RateLimited,
    /// The trade site refused the app itself, for example with a Cloudflare page.
    Blocked,
    /// The trade site rejected the search, for example because it is too complex.
    Rejected,
    Network,
    Cancelled,
    Storage,
}

/// Error shown to the user, so messages must be readable and free of response bodies.
#[derive(Debug, Clone, PartialEq, thiserror::Error, Serialize)]
#[error("{message}")]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub kind: ErrorKind,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_secs: Option<u64>,
}

pub type Result<T> = std::result::Result<T, AppError>;

impl AppError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            retry_after_secs: None,
        }
    }

    pub fn input(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Input, message)
    }

    pub fn rate_limited(retry_after_secs: u64) -> Self {
        Self {
            kind: ErrorKind::RateLimited,
            message: "The trade site's request limit is used up".into(),
            retry_after_secs: Some(retry_after_secs),
        }
    }
}

impl From<reqwest::Error> for AppError {
    fn from(e: reqwest::Error) -> Self {
        let what = if e.is_timeout() {
            "The request timed out"
        } else if e.is_connect() {
            "Could not connect"
        } else {
            "The request failed"
        };
        // without_url: search URLs carry the user's query.
        Self::new(ErrorKind::Network, format!("{what}: {}", e.without_url()))
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        Self::new(ErrorKind::Storage, format!("Local database error: {e}"))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        Self::new(ErrorKind::Network, format!("Unexpected data format: {e}"))
    }
}
