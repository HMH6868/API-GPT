use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use serde_json::Value;
use thiserror::Error;

use crate::validation::redact_sensitive;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Bad request ({reason}): {message}")]
    BadRequest { reason: String, message: String },

    #[error("Unauthorized: {0}")]
    Unauthorized(String),

    #[error("Forbidden ({reason}): {message}")]
    Forbidden { reason: String, message: String },

    #[error("Not found ({reason}): {message}")]
    NotFound { reason: String, message: String },

    #[error("Conflict ({reason}): {message}")]
    Conflict {
        reason: String,
        message: String,
        details: Option<Value>,
    },

    #[error("Too many requests: {message}")]
    TooManyRequests {
        reason: String,
        message: String,
        retry_after_secs: u64,
    },

    #[error("Gone ({reason}): {message}")]
    Gone { reason: String, message: String },

    #[error("Upstream error ({status}, {reason}): {message}")]
    Upstream {
        status: StatusCode,
        reason: String,
        message: String,
        details: Option<Value>,
    },

    #[error("Internal error: {0}")]
    Internal(String),
}

impl AppError {
    pub fn bad_request(reason: impl Into<String>, message: impl Into<String>) -> Self {
        Self::BadRequest {
            reason: reason.into(),
            message: redact_sensitive(&message.into()),
        }
    }

    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::Unauthorized(redact_sensitive(&message.into()))
    }

    pub fn forbidden(reason: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Forbidden {
            reason: reason.into(),
            message: redact_sensitive(&message.into()),
        }
    }

    pub fn not_found(reason: impl Into<String>, message: impl Into<String>) -> Self {
        Self::NotFound {
            reason: reason.into(),
            message: redact_sensitive(&message.into()),
        }
    }

    pub fn conflict(
        reason: impl Into<String>,
        message: impl Into<String>,
        details: Option<Value>,
    ) -> Self {
        Self::Conflict {
            reason: reason.into(),
            message: redact_sensitive(&message.into()),
            details,
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal(redact_sensitive(&message.into()))
    }
}

impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        tracing::error!(error = %redact_sensitive(&err.to_string()), "Database error");
        Self::Internal("Lỗi cơ sở dữ liệu nội bộ".to_string())
    }
}

#[derive(Serialize)]
struct ErrorEnvelope {
    error: ErrorBody,
}

#[derive(Serialize)]
struct ErrorBody {
    reason: String,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_after_secs: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<Value>,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, reason, message, retry_after_secs, details) = match self {
            AppError::BadRequest { reason, message } => {
                (StatusCode::BAD_REQUEST, reason, message, None, None)
            }
            AppError::Unauthorized(message) => (
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED".to_string(),
                message,
                None,
                None,
            ),
            AppError::Forbidden { reason, message } => {
                (StatusCode::FORBIDDEN, reason, message, None, None)
            }
            AppError::NotFound { reason, message } => {
                (StatusCode::NOT_FOUND, reason, message, None, None)
            }
            AppError::Conflict {
                reason,
                message,
                details,
            } => (StatusCode::CONFLICT, reason, message, None, details),
            AppError::TooManyRequests {
                reason,
                message,
                retry_after_secs,
            } => (
                StatusCode::TOO_MANY_REQUESTS,
                reason,
                message,
                Some(retry_after_secs),
                None,
            ),
            AppError::Gone { reason, message } => (StatusCode::GONE, reason, message, None, None),
            AppError::Upstream {
                status,
                reason,
                message,
                details,
            } => (status, reason, message, None, details),
            AppError::Internal(message) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR".to_string(),
                message,
                None,
                None,
            ),
        };

        let mut response = (
            status,
            Json(ErrorEnvelope {
                error: ErrorBody {
                    reason,
                    message: redact_sensitive(&message),
                    retry_after_secs,
                    details,
                },
            }),
        )
            .into_response();

        if let Some(secs) = retry_after_secs {
            if let Ok(val) = secs.to_string().parse() {
                response.headers_mut().insert("Retry-After", val);
            }
        }

        response
    }
}
