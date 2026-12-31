use std::sync::Arc;
use std::time::{Duration, SystemTime};

use axum::http::StatusCode;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, RETRY_AFTER};
use serde::de::DeserializeOwned;
use serde_json::Value;
use thiserror::Error;

use crate::config::SecretString;
use crate::error::AppError;
use crate::models::{
    ResellBalance, ResellCreateOrderRequest, ResellCreateRefundRequest, ResellEnvelope,
    ResellKeyItem, ResellKeysListData, ResellOrderPaymentStatus, ResellOrderResponse,
    ResellPaginated, ResellProduct, ResellProductSingleData, ResellProductsData,
    ResellQuoteRequest, ResellQuoteResponse, ResellRefundItem, ResellSupplierOrderItem,
    ResellWalletTransaction,
};
use crate::rate_limit::RateLimiter;
use crate::validation::redact_sensitive;

#[derive(Debug, Error)]
pub enum ResellApiError {
    #[error("Upstream transport error: {0}")]
    Transport(String),

    #[error("Upstream 5xx error ({status}, {reason:?}): {message}")]
    ServerError {
        status: u16,
        reason: Option<String>,
        message: String,
    },

    #[error("Upstream rate limited (Retry-After: {retry_after_secs}s): {message}")]
    RateLimited {
        retry_after_secs: u64,
        reason: Option<String>,
        message: String,
    },

    #[error("Upstream resource gone (410, {reason:?}): {message}")]
    Gone {
        reason: Option<String>,
        message: String,
    },

    #[error("Upstream API error ({status}, {reason}): {message}")]
    ApiError {
        status: u16,
        code: Option<i64>,
        reason: String,
        message: String,
        data: Option<Value>,
    },
}

impl ResellApiError {
    pub fn reason_code(&self) -> &str {
        match self {
            ResellApiError::Transport(_) => "UPSTREAM_TRANSPORT_ERROR",
            ResellApiError::ServerError { reason, .. } => {
                reason.as_deref().unwrap_or("UPSTREAM_SERVER_ERROR")
            }
            ResellApiError::RateLimited { reason, .. } => {
                reason.as_deref().unwrap_or("RATE_LIMITED")
            }
            ResellApiError::Gone { reason, .. } => {
                reason.as_deref().unwrap_or("ORDER_KEYS_GONE")
            }
            ResellApiError::ApiError { reason, .. } => reason.as_str(),
        }
    }

    pub fn is_ambiguous_interruption(&self) -> bool {
        matches!(
            self,
            ResellApiError::Transport(_) | ResellApiError::ServerError { .. }
        )
    }

    pub fn into_app_error(self) -> AppError {
        match self {
            ResellApiError::Transport(msg) => AppError::Upstream {
                status: StatusCode::BAD_GATEWAY,
                reason: "UPSTREAM_TRANSPORT_ERROR".to_string(),
                message: redact_sensitive(&msg),
                details: None,
            },
            ResellApiError::ServerError {
                reason, message, ..
            } => AppError::Upstream {
                status: StatusCode::BAD_GATEWAY,
                reason: reason.unwrap_or_else(|| "UPSTREAM_SERVER_ERROR".to_string()),
                message: redact_sensitive(&message),
                details: None,
            },
            ResellApiError::RateLimited {
                retry_after_secs,
                reason,
                message,
            } => AppError::TooManyRequests {
                reason: reason.unwrap_or_else(|| "RATE_LIMITED".to_string()),
                message: redact_sensitive(&message),
                retry_after_secs,
            },
            ResellApiError::Gone { reason, message } => AppError::Gone {
                reason: reason.unwrap_or_else(|| "ORDER_KEYS_GONE".to_string()),
                message: redact_sensitive(&message),
            },
            ResellApiError::ApiError {
                status,
                reason,
                message,
                data,
                ..
            } => {
                let mapped = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
                match mapped {
                    StatusCode::BAD_REQUEST => AppError::BadRequest {
                        reason,
                        message: redact_sensitive(&message),
                    },
                    StatusCode::FORBIDDEN => AppError::Forbidden {
                        reason,
                        message: redact_sensitive(&message),
                    },
                    StatusCode::NOT_FOUND => AppError::NotFound {
                        reason,
                        message: redact_sensitive(&message),
                    },
                    StatusCode::CONFLICT => AppError::Conflict {
                        reason,
                        message: redact_sensitive(&message),
                        details: data,
                    },
                    StatusCode::GONE => AppError::Gone {
                        reason,
                        message: redact_sensitive(&message),
                    },
                    _ => AppError::Upstream {
                        status: mapped,
                        reason,
                        message: redact_sensitive(&message),
                        details: data,
                    },
                }
            }
        }
    }
}

#[derive(Clone)]
pub struct ResellClient {
    http: reqwest::Client,
    base_url: String,
    token: SecretString,
    rate_limiter: Arc<RateLimiter>,
}

impl std::fmt::Debug for ResellClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ResellClient")
            .field("base_url", &self.base_url)
            .field("token", &self.token) // prints "[REDACTED]"
            .field("rate_limit_rps", &self.rate_limiter.rps())
            .finish()
    }
}

impl ResellClient {
    pub fn new(
        base_url: impl Into<String>,
        token: SecretString,
        connect_timeout: Duration,
        request_timeout: Duration,
        rate_limiter: Arc<RateLimiter>,
    ) -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .connect_timeout(connect_timeout)
            .timeout(request_timeout)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| redact_sensitive(&e.to_string()))?;

        Ok(Self {
            http,
            base_url: base_url.into().trim_end_matches('/').to_string(),
            token,
            rate_limiter,
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn rate_limiter(&self) -> &Arc<RateLimiter> {
        &self.rate_limiter
    }

    fn auth_header_value(&self) -> Result<String, ResellApiError> {
        if self.token.is_empty() {
            return Err(ResellApiError::ApiError {
                status: 401,
                code: Some(401),
                reason: "RESELL_TOKEN_MISSING".to_string(),
                message: "RESELL_TOKEN chưa được cấu hình trên máy chủ".to_string(),
                data: None,
            });
        }
        Ok(format!("Bearer {}", self.token.expose()))
    }

    async fn get_json<T: DeserializeOwned>(&self, path: &str) -> Result<T, ResellApiError> {
        let auth = self.auth_header_value()?;
        self.rate_limiter.acquire().await;

        let url = format!("{}{}", self.base_url, path);
        let resp = self
            .http
            .get(&url)
            .header(AUTHORIZATION, auth)
            .send()
            .await
            .map_err(|e| ResellApiError::Transport(redact_sensitive(&e.to_string())))?;

        self.handle_response(resp).await
    }

    async fn post_json<B: serde::Serialize, T: DeserializeOwned>(
        &self,
        path: &str,
        body: &B,
        idempotency_key: Option<&str>,
    ) -> Result<T, ResellApiError> {
        let auth = self.auth_header_value()?;
        self.rate_limiter.acquire().await;

        let url = format!("{}{}", self.base_url, path);
        let mut req = self
            .http
            .post(&url)
            .header(AUTHORIZATION, auth)
            .header(CONTENT_TYPE, "application/json")
            .json(body);

        if let Some(key) = idempotency_key {
            req = req.header("Idempotency-Key", key);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| ResellApiError::Transport(redact_sensitive(&e.to_string())))?;

        self.handle_response(resp).await
    }

    async fn handle_response<T: DeserializeOwned>(
        &self,
        resp: reqwest::Response,
    ) -> Result<T, ResellApiError> {
        let status = resp.status();
        let retry_after_secs = parse_retry_after(resp.headers().get(RETRY_AFTER));

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| ResellApiError::Transport(redact_sensitive(&e.to_string())))?;

        let parsed_raw: Option<ResellEnvelope<Value>> = serde_json::from_slice(&bytes).ok();

        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let (reason, message) = extract_error_meta(&parsed_raw, "Quá giới hạn tần suất gọi API");
            return Err(ResellApiError::RateLimited {
                retry_after_secs: retry_after_secs.unwrap_or(1).max(1),
                reason,
                message,
            });
        }

        if status == reqwest::StatusCode::GONE {
            let (reason, message) =
                extract_error_meta(&parsed_raw, "Tài nguyên đơn hàng đã hết hiệu lực tải lại (410)");
            return Err(ResellApiError::Gone { reason, message });
        }

        if status.is_server_error() {
            let (reason, message) = extract_error_meta(
                &parsed_raw,
                &format!("Lỗi máy chủ upstream HTTP {}", status.as_u16()),
            );
            return Err(ResellApiError::ServerError {
                status: status.as_u16(),
                reason,
                message,
            });
        }

        // Strict envelope check: HTTP 200 AND JSON `code == 0`
        if status == reqwest::StatusCode::OK {
            let envelope: ResellEnvelope<Value> = serde_json::from_slice(&bytes).map_err(|e| {
                ResellApiError::Transport(format!(
                    "Phản hồi upstream không hoàn chỉnh hoặc sai JSON: {}",
                    redact_sensitive(&e.to_string())
                ))
            })?;

            if envelope.code == 0 {
                let data_val = envelope.data.ok_or_else(|| {
                    ResellApiError::Transport(
                        "Phản hồi upstream thiếu trường data dù code == 0".to_string(),
                    )
                })?;
                return serde_json::from_value::<T>(data_val).map_err(|e| {
                    ResellApiError::Transport(format!(
                        "Không thể giải mã trường data từ upstream: {}",
                        redact_sensitive(&e.to_string())
                    ))
                });
            }

            let reason = envelope
                .reason
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("UPSTREAM_CODE_{}", envelope.code));
            let message = envelope
                .message
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("Upstream trả về mã lỗi {}", envelope.code));
            return Err(ResellApiError::ApiError {
                status: 400,
                code: Some(envelope.code),
                reason,
                message: redact_sensitive(&message),
                data: envelope.data,
            });
        }

        // Non-200 4xx error
        let (code, reason, message, data) = match parsed_raw {
            Some(env) => (
                Some(env.code),
                env.reason
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| format!("HTTP_{}", status.as_u16())),
                env.message
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| format!("Lỗi upstream HTTP {}", status.as_u16())),
                env.data,
            ),
            None => (
                None,
                format!("HTTP_{}", status.as_u16()),
                format!("Lỗi upstream HTTP {}", status.as_u16()),
                None,
            ),
        };

        Err(ResellApiError::ApiError {
            status: status.as_u16(),
            code,
            reason,
            message: redact_sensitive(&message),
            data,
        })
    }

    // ------------------------------------------------------------------------
    // 1. Balance (Admin only)
    // ------------------------------------------------------------------------
    pub async fn get_balance(&self) -> Result<ResellBalance, ResellApiError> {
        self.get_json("/balance").await
    }

    // ------------------------------------------------------------------------
    // 2. Products
    // ------------------------------------------------------------------------
    pub async fn list_products(&self) -> Result<Vec<ResellProduct>, ResellApiError> {
        let data: ResellProductsData = self.get_json("/products").await?;
        Ok(data.products)
    }

    pub async fn get_product(&self, product_id: &str) -> Result<ResellProduct, ResellApiError> {
        let encoded = urlencoding::encode(product_id);
        let data: ResellProductSingleData = self.get_json(&format!("/products/{encoded}")).await?;
        Ok(data.product)
    }

    // ------------------------------------------------------------------------
    // 3. Quote
    // ------------------------------------------------------------------------
    pub async fn quote_product(
        &self,
        product_id: &str,
        quantity: i64,
    ) -> Result<ResellQuoteResponse, ResellApiError> {
        let encoded = urlencoding::encode(product_id);
        self.post_json(
            &format!("/products/{encoded}/quote"),
            &ResellQuoteRequest { quantity },
            None,
        )
        .await
    }

    // ------------------------------------------------------------------------
    // 4. Orders & Reconciliation
    // ------------------------------------------------------------------------
    pub async fn create_order(
        &self,
        req: &ResellCreateOrderRequest,
    ) -> Result<ResellOrderResponse, ResellApiError> {
        self.post_json("/orders", req, Some(&req.request_id)).await
    }

    pub async fn get_order_payment_status_by_request(
        &self,
        request_id: &str,
    ) -> Result<ResellOrderPaymentStatus, ResellApiError> {
        let encoded = urlencoding::encode(request_id);
        self.get_json(&format!("/orders/by-request/{encoded}/payment-status"))
            .await
    }

    pub async fn get_order_payment_status_by_id(
        &self,
        order_id: &str,
    ) -> Result<ResellOrderPaymentStatus, ResellApiError> {
        let encoded = urlencoding::encode(order_id);
        self.get_json(&format!("/orders/{encoded}/payment-status"))
            .await
    }

    pub async fn get_order_by_request(
        &self,
        request_id: &str,
    ) -> Result<ResellOrderResponse, ResellApiError> {
        let encoded = urlencoding::encode(request_id);
        self.get_json(&format!("/orders/by-request/{encoded}")).await
    }

    pub async fn get_order_by_id(
        &self,
        order_id: &str,
    ) -> Result<ResellOrderResponse, ResellApiError> {
        let encoded = urlencoding::encode(order_id);
        self.get_json(&format!("/orders/{encoded}")).await
    }

    pub async fn list_orders(
        &self,
        page: i64,
    ) -> Result<ResellPaginated<ResellSupplierOrderItem>, ResellApiError> {
        let p = page.max(1);
        self.get_json(&format!("/orders?page={p}")).await
    }

    pub async fn list_wallet_transactions(
        &self,
        page: i64,
    ) -> Result<ResellPaginated<ResellWalletTransaction>, ResellApiError> {
        let p = page.max(1);
        self.get_json(&format!("/wallet/transactions?page={p}"))
            .await
    }

    // ------------------------------------------------------------------------
    // 5. Admin Key Lookup & Refunds
    // ------------------------------------------------------------------------
    pub async fn list_keys(
        &self,
        page: i64,
        status: &str,
        search: &str,
    ) -> Result<ResellKeysListData, ResellApiError> {
        let p = page.max(1);
        let st = urlencoding::encode(status);
        let q = urlencoding::encode(search);
        self.get_json(&format!("/keys?page={p}&status={st}&search={q}"))
            .await
    }

    pub async fn get_key_quote(&self, key_id: &str) -> Result<ResellKeyItem, ResellApiError> {
        let encoded = urlencoding::encode(key_id);
        self.get_json(&format!("/keys/{encoded}")).await
    }

    pub async fn create_refund(
        &self,
        req: &ResellCreateRefundRequest,
    ) -> Result<ResellRefundItem, ResellApiError> {
        self.post_json("/refunds", req, Some(&req.request_id)).await
    }

    pub async fn list_refunds(
        &self,
        page: i64,
        status: &str,
        search: &str,
    ) -> Result<ResellPaginated<ResellRefundItem>, ResellApiError> {
        let p = page.max(1);
        let st = urlencoding::encode(status);
        let q = urlencoding::encode(search);
        self.get_json(&format!("/refunds?page={p}&status={st}&search={q}"))
            .await
    }
}

fn extract_error_meta(
    parsed: &Option<ResellEnvelope<Value>>,
    fallback_msg: &str,
) -> (Option<String>, String) {
    match parsed {
        Some(env) => (
            env.reason.clone().filter(|s| !s.is_empty()),
            redact_sensitive(
                env.message
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(fallback_msg),
            ),
        ),
        None => (None, fallback_msg.to_string()),
    }
}

fn parse_retry_after(header: Option<&reqwest::header::HeaderValue>) -> Option<u64> {
    let raw = header?.to_str().ok()?.trim();
    if let Ok(secs) = raw.parse::<u64>() {
        return Some(secs);
    }
    if let Ok(target) = httpdate::parse_http_date(raw) {
        if let Ok(diff) = target.duration_since(SystemTime::now()) {
            return Some(diff.as_secs().max(1));
        }
        return Some(1);
    }
    None
}
