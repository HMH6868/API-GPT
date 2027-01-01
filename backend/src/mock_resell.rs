use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::RwLock;

use crate::models::{
    ResellBalance, ResellCreateOrderRequest, ResellCreateRefundRequest, ResellKeyItem,
    ResellKeysListData, ResellKeysSummary, ResellOrderPaymentStatus, ResellOrderResponse,
    ResellPaginated, ResellProduct, ResellQuoteProduct, ResellQuoteResponse, ResellRefundItem,
    ResellSupplierOrderItem, ResellWalletTransaction,
};
use crate::validation::{
    mask_api_key, new_uuid_v4, validate_key_or_refund_search, validate_key_status,
    validate_refund_reason, validate_refund_status,
};

#[derive(Debug, Clone)]
pub enum MockOrderFault {
    /// Returns HTTP 500 without debiting or recording the order (so payment-status returns 404 ORDER_NOT_FOUND).
    FailBeforeDebit500,
    /// Debits wallet & creates order cleanly, then returns HTTP 500 to simulate disconnect after debit.
    FailAfterDebit500,
    /// Debits wallet & creates order cleanly, then returns HTTP 200 with truncated/invalid JSON body.
    TruncatedBodyAfterDebit,
    /// Returns a specific HTTP status + error reason (+ optional Retry-After header).
    HttpError {
        status: u16,
        reason: String,
        message: String,
        retry_after_secs: Option<u64>,
    },
}

#[derive(Debug, Clone)]
pub enum MockRefundFault {
    /// Returns HTTP 500 without recording the refund.
    FailBeforeRecord500,
    /// Processes and records the refund, then returns HTTP 500 to simulate interruption after submission.
    FailAfterRecord500,
    /// Returns a specific HTTP status + error reason.
    HttpError {
        status: u16,
        reason: String,
        message: String,
    },
}

#[derive(Debug, Clone)]
pub struct MockStoredOrder {
    pub id: String,
    pub request_id: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub wholesale_vnd: i64,
    pub debited_usd: f64,
    pub keys: Vec<String>,
    pub payment_status: String,
    pub refunded_count: i64,
    pub refunded_vnd: i64,
    pub created_at: String,
}

#[derive(Debug, Clone)]
pub struct MockStoredKey {
    pub key_id: String,
    pub order_id: String,
    pub raw_key: String,
    pub masked_key: String,
    pub status: String,
    pub tokens_used: i64,
    pub token_limit: i64,
    pub original_wholesale_vnd: i64,
    pub original_debited_usd: f64,
    pub mode: String, // auto | review | disabled
    pub modified: bool,
    pub redeem_topup_tokens: i64,
    pub pending_id: Option<String>,
    pub created_at: String,
}

impl MockStoredKey {
    pub fn to_quote_item(&self) -> ResellKeyItem {
        let (refund_vnd, refund_usd) = compute_prorata_refund(
            self.tokens_used,
            self.token_limit,
            self.original_wholesale_vnd,
            self.original_debited_usd,
        );

        let (eligible, block_reason) = if self.mode == "disabled" {
            (false, Some("REFUND_DISABLED".to_string()))
        } else if self.status == "refunded" {
            (false, Some("ALREADY_REFUNDED".to_string()))
        } else if self.status == "pending" || self.pending_id.is_some() {
            (false, Some("REFUND_PENDING".to_string()))
        } else if self.status == "unavailable" {
            (false, Some("KEY_UNAVAILABLE".to_string()))
        } else if self.status == "expired" {
            (false, Some("KEY_EXHAUSTED_OR_EXPIRED".to_string()))
        } else if self.modified {
            (false, Some("KEY_MODIFIED".to_string()))
        } else if self.redeem_topup_tokens > 0 {
            (false, Some("REDEEM_TOPUP_NOT_ELIGIBLE".to_string()))
        } else if self.status == "exhausted" || self.tokens_used >= self.token_limit || refund_vnd <= 0 {
            (false, Some("KEY_EXHAUSTED".to_string()))
        } else {
            (true, None)
        };

        ResellKeyItem {
            key_id: self.key_id.clone(),
            order_id: self.order_id.clone(),
            masked_key: self.masked_key.clone(),
            status: self.status.clone(),
            tokens_used: self.tokens_used,
            token_limit: self.token_limit,
            eligible,
            block_reason,
            pending_id: self.pending_id.clone(),
            refund_vnd: if eligible { refund_vnd } else { 0 },
            refund_usd: if eligible { refund_usd } else { 0.0 },
            mode: self.mode.clone(),
            modified: self.modified,
            redeem_topup_tokens: self.redeem_topup_tokens,
            created_at: Some(self.created_at.clone()),
        }
    }
}

/// Pro-rata refund calculation:
/// remaining token ratio * original wholesale_vnd (rounded to nearest VND)
/// and USD debited (rounded to 8 decimals).
/// 0% used -> 100%, 90% used -> 10%, 100% used -> 0%.
pub fn compute_prorata_refund(
    tokens_used: i64,
    token_limit: i64,
    original_wholesale_vnd: i64,
    original_debited_usd: f64,
) -> (i64, f64) {
    if token_limit <= 0 || tokens_used >= token_limit {
        return (0, 0.0);
    }
    let remaining = (token_limit - tokens_used.max(0)) as f64;
    let ratio = (remaining / token_limit as f64).clamp(0.0, 1.0);
    let refund_vnd = ((original_wholesale_vnd as f64) * ratio).round() as i64;
    let refund_usd = round8(original_debited_usd * ratio);
    (refund_vnd, refund_usd)
}

pub fn round8(val: f64) -> f64 {
    (val * 100_000_000.0).round() / 100_000_000.0
}

#[derive(Debug)]
pub struct MockResellData {
    pub expected_token: String,
    pub balance_usd: f64,
    pub rate_vnd: i64,
    pub topup_url: String,
    pub products: Vec<ResellProduct>,
    pub orders: Vec<MockStoredOrder>,
    pub keys: Vec<MockStoredKey>,
    pub wallet_transactions: Vec<ResellWalletTransaction>,
    pub refunds: Vec<ResellRefundItem>,
    pub refund_payloads_by_request: HashMap<String, ResellCreateRefundRequest>,
    pub gone_orders: HashSet<String>,
    pub next_key_id_counter: u64,

    // Fault injection & observability for integration tests
    pub order_faults: VecDeque<MockOrderFault>,
    pub refund_faults: VecDeque<MockRefundFault>,
    pub reject_next_review_refund: bool,
    pub post_orders_calls: Vec<ResellCreateOrderRequest>,
    pub post_refunds_calls: Vec<ResellCreateRefundRequest>,
}

impl MockResellData {
    pub fn new(expected_token: impl Into<String>) -> Self {
        let now = Utc::now();
        let rate_vnd = 25_500_i64;
        let balance_usd = 485.50_f64;

        let products = vec![
            ResellProduct {
                id: "pkg-gpt-50m-30d".to_string(),
                product_id: Some("pkg-gpt-50m-30d".to_string()),
                name: "GPT API 50M Token — 30 ngày".to_string(),
                description: "Hạn mức 50 triệu token GPT-4o / GPT-4.1\nThời hạn 30 ngày tính từ lần gọi API thành công đầu tiên\nEndpoint tương thích OpenAI: https://api.infinityapi.pro/v1\nPhù hợp cá nhân và thử nghiệm sản phẩm".to_string(),
                millions: 50,
                validity_days: 30,
                stock: 48,
                enabled: true,
                available: true,
                max_quantity: 50,
                wholesale_vnd: 120_000,
                retail_vnd: 165_000,
            },
            ResellProduct {
                id: "pkg-gpt-100m-30d".to_string(),
                product_id: Some("pkg-gpt-100m-30d".to_string()),
                name: "GPT API 100M Token — 30 ngày".to_string(),
                description: "Hạn mức 100 triệu token GPT-4o / GPT-4.1 / o3-mini\nThời hạn 30 ngày tính từ lần gọi API thành công đầu tiên\nEndpoint tương thích OpenAI: https://api.infinityapi.pro/v1\nTối ưu cho lập trình viên và nhóm phát triển".to_string(),
                millions: 100,
                validity_days: 30,
                stock: 35,
                enabled: true,
                available: true,
                max_quantity: 50,
                wholesale_vnd: 220_000,
                retail_vnd: 295_000,
            },
            ResellProduct {
                id: "pkg-gpt-100m-90d".to_string(),
                product_id: Some("pkg-gpt-100m-90d".to_string()),
                name: "GPT API 100M Token — 90 ngày".to_string(),
                description: "Hạn mức 100 triệu token dùng dài hạn 90 ngày\nThời hạn 90 ngày tính từ lần gọi API thành công đầu tiên\nEndpoint tương thích OpenAI: https://api.infinityapi.pro/v1\nTiết kiệm cho tác vụ chạy định kỳ".to_string(),
                millions: 100,
                validity_days: 90,
                stock: 22,
                enabled: true,
                available: true,
                max_quantity: 30,
                wholesale_vnd: 265_000,
                retail_vnd: 350_000,
            },
            ResellProduct {
                id: "pkg-gpt-500m-30d".to_string(),
                product_id: Some("pkg-gpt-500m-30d".to_string()),
                name: "GPT API 500M Token — 30 ngày".to_string(),
                description: "Hạn mức 500 triệu token băng thông cao\nThời hạn 30 ngày tính từ lần gọi API thành công đầu tiên\nEndpoint tương thích OpenAI: https://api.infinityapi.pro/v1\nDành cho hệ thống production và chatbot doanh nghiệp".to_string(),
                millions: 500,
                validity_days: 30,
                stock: 14,
                enabled: true,
                available: true,
                max_quantity: 20,
                wholesale_vnd: 980_000,
                retail_vnd: 1_250_000,
            },
            ResellProduct {
                id: "pkg-gpt-1000m-90d".to_string(),
                product_id: Some("pkg-gpt-1000m-90d".to_string()),
                name: "GPT API 1000M Token — 90 ngày".to_string(),
                description: "Hạn mức 1 tỷ token quy mô lớn, hạn dùng 90 ngày\nThời hạn 90 ngày tính từ lần gọi API thành công đầu tiên\nEndpoint tương thích OpenAI: https://api.infinityapi.pro/v1\nTối ưu chi phí đơn vị trên mỗi triệu token".to_string(),
                millions: 1000,
                validity_days: 90,
                stock: 8,
                enabled: true,
                available: true,
                max_quantity: 10,
                wholesale_vnd: 1_950_000,
                retail_vnd: 2_450_000,
            },
            ResellProduct {
                id: "pkg-gpt-200m-30d-oos".to_string(),
                product_id: Some("pkg-gpt-200m-30d-oos".to_string()),
                name: "GPT API 200M Token — 30 ngày".to_string(),
                description: "Hạn mức 200 triệu token GPT-4o\nHiện tạm hết kho từ nhà cung cấp\nVui lòng chọn gói 100M hoặc 500M thay thế".to_string(),
                millions: 200,
                validity_days: 30,
                stock: 0,
                enabled: true,
                available: false,
                max_quantity: 20,
                wholesale_vnd: 420_000,
                retail_vnd: 550_000,
            },
        ];

        // Pre-seeded realistic supplier orders (deterministic UUIDs so UI & tests can inspect them)
        let seed_order_1_id = "11111111-1111-4111-8111-111111111101".to_string();
        let seed_order_1_req = "22222222-2222-4222-8222-222222222201".to_string();
        let seed_order_2_id = "11111111-1111-4111-8111-111111111102".to_string();
        let seed_order_2_req = "22222222-2222-4222-8222-222222222202".to_string();
        let seed_order_3_id = "11111111-1111-4111-8111-111111111103".to_string();
        let seed_order_3_req = "22222222-2222-4222-8222-222222222203".to_string();

        let t1 = (now - Duration::days(3)).to_rfc3339();
        let t2 = (now - Duration::days(2)).to_rfc3339();
        let t3 = (now - Duration::days(1)).to_rfc3339();

        let orders = vec![
            MockStoredOrder {
                id: seed_order_1_id.clone(),
                request_id: seed_order_1_req,
                millions: 100,
                validity_days: 30,
                quantity: 4,
                wholesale_vnd: 220_000,
                debited_usd: round8((880_000.0) / rate_vnd as f64),
                keys: vec![
                    "sk-mock-seed-0001-993A".to_string(),
                    "sk-mock-seed-0002-995B".to_string(),
                    "sk-mock-seed-0003-996C".to_string(),
                    "sk-mock-seed-0004-997D".to_string(),
                ],
                payment_status: "paid".to_string(),
                refunded_count: 0,
                refunded_vnd: 0,
                created_at: t1.clone(),
            },
            MockStoredOrder {
                id: seed_order_2_id.clone(),
                request_id: seed_order_2_req,
                millions: 50,
                validity_days: 30,
                quantity: 2,
                wholesale_vnd: 120_000,
                debited_usd: round8((240_000.0) / rate_vnd as f64),
                keys: vec![
                    "sk-mock-seed-0005-994E".to_string(),
                    "sk-mock-seed-0006-998F".to_string(),
                ],
                payment_status: "paid".to_string(),
                refunded_count: 0,
                refunded_vnd: 0,
                created_at: t2.clone(),
            },
            MockStoredOrder {
                id: seed_order_3_id.clone(),
                request_id: seed_order_3_req,
                millions: 100,
                validity_days: 30,
                quantity: 2,
                wholesale_vnd: 220_000,
                debited_usd: round8((440_000.0) / rate_vnd as f64),
                keys: vec![
                    "sk-mock-seed-0007-999G".to_string(),
                    "sk-mock-seed-0008-100H".to_string(),
                ],
                payment_status: "paid".to_string(),
                refunded_count: 1,
                refunded_vnd: 220_000,
                created_at: t3.clone(),
            },
        ];

        let unit_100m_usd = round8(220_000.0 / rate_vnd as f64);
        let unit_50m_usd = round8(120_000.0 / rate_vnd as f64);

        // Pre-seeded masked keys covering EVERY edge case in the spec!
        // Note: "9007199254740993" exceeds JS Number.MAX_SAFE_INTEGER (9007199254740991)
        let keys = vec![
            MockStoredKey {
                key_id: "9007199254740993".to_string(),
                order_id: seed_order_1_id.clone(),
                raw_key: "sk-mock-seed-0001-993A".to_string(),
                masked_key: "sk-****993A".to_string(),
                status: "active".to_string(),
                tokens_used: 90_000_000,
                token_limit: 100_000_000,
                original_wholesale_vnd: 220_000,
                original_debited_usd: unit_100m_usd,
                mode: "auto".to_string(),
                modified: false,
                redeem_topup_tokens: 0,
                pending_id: None,
                created_at: t1.clone(),
            },
            MockStoredKey {
                key_id: "9007199254740994".to_string(),
                order_id: seed_order_2_id.clone(),
                raw_key: "sk-mock-seed-0005-994E".to_string(),
                masked_key: "sk-****994E".to_string(),
                status: "unused".to_string(),
                tokens_used: 0,
                token_limit: 50_000_000,
                original_wholesale_vnd: 120_000,
                original_debited_usd: unit_50m_usd,
                mode: "review".to_string(),
                modified: false,
                redeem_topup_tokens: 0,
                pending_id: None,
                created_at: t2.clone(),
            },
            MockStoredKey {
                key_id: "9007199254740995".to_string(),
                order_id: seed_order_1_id.clone(),
                raw_key: "sk-mock-seed-0002-995B".to_string(),
                masked_key: "sk-****995B".to_string(),
                status: "active".to_string(),
                tokens_used: 25_000_000,
                token_limit: 100_000_000,
                original_wholesale_vnd: 220_000,
                original_debited_usd: unit_100m_usd,
                mode: "auto".to_string(),
                modified: true,
                redeem_topup_tokens: 0,
                pending_id: None,
                created_at: t1.clone(),
            },
            MockStoredKey {
                key_id: "9007199254740996".to_string(),
                order_id: seed_order_1_id.clone(),
                raw_key: "sk-mock-seed-0003-996C".to_string(),
                masked_key: "sk-****996C".to_string(),
                status: "active".to_string(),
                tokens_used: 15_000_000,
                token_limit: 100_000_000,
                original_wholesale_vnd: 220_000,
                original_debited_usd: unit_100m_usd,
                mode: "auto".to_string(),
                modified: false,
                redeem_topup_tokens: 20_000_000,
                pending_id: None,
                created_at: t1.clone(),
            },
            MockStoredKey {
                key_id: "9007199254740997".to_string(),
                order_id: seed_order_1_id.clone(),
                raw_key: "sk-mock-seed-0004-997D".to_string(),
                masked_key: "sk-****997D".to_string(),
                status: "exhausted".to_string(),
                tokens_used: 100_000_000,
                token_limit: 100_000_000,
                original_wholesale_vnd: 220_000,
                original_debited_usd: unit_100m_usd,
                mode: "auto".to_string(),
                modified: false,
                redeem_topup_tokens: 0,
                pending_id: None,
                created_at: t1.clone(),
            },
            MockStoredKey {
                key_id: "9007199254740998".to_string(),
                order_id: seed_order_2_id.clone(),
                raw_key: "sk-mock-seed-0006-998F".to_string(),
                masked_key: "sk-****998F".to_string(),
                status: "active".to_string(),
                tokens_used: 5_000_000,
                token_limit: 50_000_000,
                original_wholesale_vnd: 120_000,
                original_debited_usd: unit_50m_usd,
                mode: "disabled".to_string(),
                modified: false,
                redeem_topup_tokens: 0,
                pending_id: None,
                created_at: t2.clone(),
            },
            MockStoredKey {
                key_id: "9007199254740999".to_string(),
                order_id: seed_order_3_id.clone(),
                raw_key: "sk-mock-seed-0007-999G".to_string(),
                masked_key: "sk-****999G".to_string(),
                status: "unused".to_string(),
                tokens_used: 0,
                token_limit: 100_000_000,
                original_wholesale_vnd: 220_000,
                original_debited_usd: unit_100m_usd,
                mode: "auto".to_string(),
                modified: false,
                redeem_topup_tokens: 0,
                pending_id: None,
                created_at: t3.clone(),
            },
            MockStoredKey {
                key_id: "9007199254741000".to_string(),
                order_id: seed_order_3_id.clone(),
                raw_key: "sk-mock-seed-0008-100H".to_string(),
                masked_key: "sk-****100H".to_string(),
                status: "refunded".to_string(),
                tokens_used: 0,
                token_limit: 100_000_000,
                original_wholesale_vnd: 220_000,
                original_debited_usd: unit_100m_usd,
                mode: "auto".to_string(),
                modified: false,
                redeem_topup_tokens: 0,
                pending_id: None,
                created_at: t3.clone(),
            },
        ];

        let seed_refund_1_id = "33333333-3333-4333-8333-333333333301".to_string();
        let seed_refund_1_req = "44444444-4444-4444-8444-444444444401".to_string();

        let refunds = vec![ResellRefundItem {
            refund_id: seed_refund_1_id,
            request_id: seed_refund_1_req,
            key_id: "9007199254741000".to_string(),
            order_id: seed_order_3_id.clone(),
            masked_key: "sk-****100H".to_string(),
            status: "approved".to_string(),
            mode: "auto".to_string(),
            amount_vnd: 220_000,
            amount_usd: unit_100m_usd,
            reason: "Khách hủy đơn trước khi kích hoạt khóa".to_string(),
            reject_reason: None,
            created_at: (now - Duration::hours(18)).to_rfc3339(),
            updated_at: Some((now - Duration::hours(18)).to_rfc3339()),
        }];

        let wallet_transactions = vec![
            ResellWalletTransaction {
                id: "55555555-5555-4555-8555-555555555504".to_string(),
                tx_type: "resell_refund".to_string(),
                order_id: Some(seed_order_3_id.clone()),
                amount_usd: unit_100m_usd,
                amount_vnd: 220_000,
                balance_after_usd: balance_usd,
                description: "Hoàn tiền khóa sk-****100H".to_string(),
                created_at: (now - Duration::hours(18)).to_rfc3339(),
            },
            ResellWalletTransaction {
                id: "55555555-5555-4555-8555-555555555503".to_string(),
                tx_type: "resell_purchase".to_string(),
                order_id: Some(seed_order_3_id),
                amount_usd: -round8(440_000.0 / rate_vnd as f64),
                amount_vnd: -440_000,
                balance_after_usd: round8(balance_usd - unit_100m_usd),
                description: "Mua 2 khóa GPT 100M / 30 ngày".to_string(),
                created_at: t3,
            },
            ResellWalletTransaction {
                id: "55555555-5555-4555-8555-555555555502".to_string(),
                tx_type: "resell_purchase".to_string(),
                order_id: Some(seed_order_2_id),
                amount_usd: -round8(240_000.0 / rate_vnd as f64),
                amount_vnd: -240_000,
                balance_after_usd: round8(balance_usd + 8.62745098),
                description: "Mua 2 khóa GPT 50M / 30 ngày".to_string(),
                created_at: t2,
            },
            ResellWalletTransaction {
                id: "55555555-5555-4555-8555-555555555501".to_string(),
                tx_type: "resell_purchase".to_string(),
                order_id: Some(seed_order_1_id),
                amount_usd: -round8(880_000.0 / rate_vnd as f64),
                amount_vnd: -880_000,
                balance_after_usd: round8(balance_usd + 18.03921569),
                description: "Mua 4 khóa GPT 100M / 30 ngày".to_string(),
                created_at: t1,
            },
        ];

        Self {
            expected_token: expected_token.into(),
            balance_usd,
            rate_vnd,
            topup_url: "https://infinityapi.pro/wallet/topup".to_string(),
            products,
            orders,
            keys,
            wallet_transactions,
            refunds,
            refund_payloads_by_request: HashMap::new(),
            gone_orders: HashSet::new(),
            next_key_id_counter: 9007199254741100,
            order_faults: VecDeque::new(),
            refund_faults: VecDeque::new(),
            reject_next_review_refund: false,
            post_orders_calls: Vec::new(),
            post_refunds_calls: Vec::new(),
        }
    }

    pub fn balance_vnd(&self) -> i64 {
        (self.balance_usd * self.rate_vnd as f64).round() as i64
    }

    /// Resets mock server state back to initial seeded packages, balance, keys, and orders.
    pub fn reset(&mut self) {
        let token = self.expected_token.clone();
        *self = Self::new(token);
    }

    /// Approves or rejects a `pending` `review`-mode refund, updating wallet `resell_refund`
    /// ledger, key status, and order `refunded_count`/`refunded_vnd`.
    pub fn resolve_pending_refund(
        &mut self,
        refund_id: &str,
        approve: bool,
        reject_reason: Option<String>,
    ) -> Result<ResellRefundItem, String> {
        let now = Utc::now().to_rfc3339();
        let idx = self
            .refunds
            .iter()
            .position(|r| r.refund_id == refund_id || r.request_id == refund_id)
            .ok_or_else(|| "Không tìm thấy yêu cầu hoàn tiền".to_string())?;

        if self.refunds[idx].status != "pending" {
            return Err(format!(
                "Khoản hoàn đang ở trạng thái '{}', chỉ duyệt/từ chối được khoản 'pending'",
                self.refunds[idx].status
            ));
        }

        let key_id = self.refunds[idx].key_id.clone();
        let order_id = self.refunds[idx].order_id.clone();
        let masked_key = self.refunds[idx].masked_key.clone();
        let amount_vnd = self.refunds[idx].amount_vnd;
        let amount_usd = self.refunds[idx].amount_usd;

        if approve {
            self.refunds[idx].status = "approved".to_string();
            self.refunds[idx].reject_reason = None;
            self.refunds[idx].updated_at = Some(now.clone());

            self.balance_usd = round8(self.balance_usd + amount_usd);
            let balance_after = self.balance_usd;

            if let Some(key) = self.keys.iter_mut().find(|k| k.key_id == key_id) {
                key.status = "refunded".to_string();
                key.pending_id = None;
            }
            if let Some(ord) = self.orders.iter_mut().find(|o| o.id == order_id) {
                ord.refunded_count += 1;
                ord.refunded_vnd += amount_vnd;
            }

            self.wallet_transactions.insert(
                0,
                ResellWalletTransaction {
                    id: new_uuid_v4(),
                    tx_type: "resell_refund".to_string(),
                    order_id: Some(order_id),
                    amount_usd,
                    amount_vnd,
                    balance_after_usd: balance_after,
                    description: format!("Hoàn tiền khóa {masked_key} (duyệt review)"),
                    created_at: now,
                },
            );
        } else {
            self.refunds[idx].status = "rejected".to_string();
            self.refunds[idx].reject_reason = Some(
                reject_reason
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "Quản trị viên InfinityAPI từ chối yêu cầu hoàn".to_string()),
            );
            self.refunds[idx].updated_at = Some(now);

            if let Some(key) = self.keys.iter_mut().find(|k| k.key_id == key_id) {
                key.status = if key.tokens_used > 0 {
                    "active".to_string()
                } else {
                    "unused".to_string()
                };
                key.pending_id = None;
            }
        }

        Ok(self.refunds[idx].clone())
    }

    pub fn snapshot(&self, base_url: &str) -> MockStateSnapshot {
        let products = self
            .products
            .iter()
            .map(|p| MockProductBrief {
                product_id: p.canonical_id(),
                name: p.name.clone(),
                millions: p.millions,
                validity_days: p.validity_days,
                wholesale_vnd: p.wholesale_vnd,
                retail_vnd: p.retail_vnd,
                stock: p.stock,
                enabled: p.enabled,
                available: p.available,
            })
            .collect();

        let orders = self
            .orders
            .iter()
            .take(15)
            .map(|o| MockOrderBrief {
                id: o.id.clone(),
                request_id: o.request_id.clone(),
                millions: o.millions,
                validity_days: o.validity_days,
                quantity: o.quantity,
                wholesale_vnd: o.wholesale_vnd,
                debited_usd: o.debited_usd,
                payment_status: o.payment_status.clone(),
                refunded_count: o.refunded_count,
                refunded_vnd: o.refunded_vnd,
                gone: self.gone_orders.contains(&o.id) || self.gone_orders.contains(&o.request_id),
                created_at: o.created_at.clone(),
            })
            .collect();

        let pending_refunds = self
            .refunds
            .iter()
            .filter(|r| r.status == "pending")
            .cloned()
            .collect();

        MockStateSnapshot {
            mock_base_url: base_url.to_string(),
            balance_usd: self.balance_usd,
            balance_vnd: self.balance_vnd(),
            rate_vnd: self.rate_vnd,
            post_orders_count: self.post_orders_calls.len(),
            post_refunds_count: self.post_refunds_calls.len(),
            queued_order_faults: self.order_faults.iter().map(describe_order_fault).collect(),
            queued_refund_faults: self
                .refund_faults
                .iter()
                .map(describe_refund_fault)
                .collect(),
            products,
            pending_refunds,
            recent_orders: orders,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MockProductBrief {
    pub product_id: String,
    pub name: String,
    pub millions: i64,
    pub validity_days: i64,
    pub wholesale_vnd: i64,
    pub retail_vnd: i64,
    pub stock: i64,
    pub enabled: bool,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MockOrderBrief {
    pub id: String,
    pub request_id: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub wholesale_vnd: i64,
    pub debited_usd: f64,
    pub payment_status: String,
    pub refunded_count: i64,
    pub refunded_vnd: i64,
    pub gone: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct MockStateSnapshot {
    pub mock_base_url: String,
    pub balance_usd: f64,
    pub balance_vnd: i64,
    pub rate_vnd: i64,
    pub post_orders_count: usize,
    pub post_refunds_count: usize,
    pub queued_order_faults: Vec<String>,
    pub queued_refund_faults: Vec<String>,
    pub products: Vec<MockProductBrief>,
    pub pending_refunds: Vec<ResellRefundItem>,
    pub recent_orders: Vec<MockOrderBrief>,
}

pub fn describe_order_fault(fault: &MockOrderFault) -> String {
    match fault {
        MockOrderFault::FailBeforeDebit500 => "500 trước trừ tiền (retry 404)".to_string(),
        MockOrderFault::FailAfterDebit500 => "500 sau khi trừ tiền (đối soát paid)".to_string(),
        MockOrderFault::TruncatedBodyAfterDebit => "Đứt gói JSON sau trừ tiền".to_string(),
        MockOrderFault::HttpError {
            status,
            reason,
            retry_after_secs,
            ..
        } => {
            if let Some(ra) = retry_after_secs {
                format!("HTTP {status} {reason} (Retry-After: {ra}s)")
            } else {
                format!("HTTP {status} {reason}")
            }
        }
    }
}

pub fn describe_refund_fault(fault: &MockRefundFault) -> String {
    match fault {
        MockRefundFault::FailBeforeRecord500 => "500 trước khi ghi nhận hoàn".to_string(),
        MockRefundFault::FailAfterRecord500 => "500 sau khi ghi nhận hoàn (đối soát)".to_string(),
        MockRefundFault::HttpError { status, reason, .. } => format!("HTTP {status} {reason}"),
    }
}

pub fn parse_order_fault(code: &str) -> Option<MockOrderFault> {
    match code.trim().to_ascii_lowercase().as_str() {
        "fail_before_debit_500" => Some(MockOrderFault::FailBeforeDebit500),
        "fail_after_debit_500" => Some(MockOrderFault::FailAfterDebit500),
        "truncated_after_debit" => Some(MockOrderFault::TruncatedBodyAfterDebit),
        "price_changed" => Some(MockOrderFault::HttpError {
            status: 409,
            reason: "PRICE_CHANGED".to_string(),
            message: "Giá nhập của gói khóa đã thay đổi, cần báo giá lại".to_string(),
            retry_after_secs: None,
        }),
        "out_of_stock" => Some(MockOrderFault::HttpError {
            status: 409,
            reason: "OUT_OF_STOCK".to_string(),
            message: "Kho tạm hết khóa cho gói này".to_string(),
            retry_after_secs: None,
        }),
        "product_unavailable" => Some(MockOrderFault::HttpError {
            status: 409,
            reason: "PRODUCT_UNAVAILABLE".to_string(),
            message: "Gói khóa hiện đang tạm ngừng mở bán".to_string(),
            retry_after_secs: None,
        }),
        "insufficient_balance" => Some(MockOrderFault::HttpError {
            status: 402,
            reason: "INSUFFICIENT_BALANCE".to_string(),
            message: "Số dư ví USD của đại lý không đủ".to_string(),
            retry_after_secs: None,
        }),
        "order_conflict" => Some(MockOrderFault::HttpError {
            status: 409,
            reason: "ORDER_CONFLICT".to_string(),
            message: "Xung đột request_id với đơn hàng trước đó".to_string(),
            retry_after_secs: None,
        }),
        "order_keys_unavailable" => Some(MockOrderFault::HttpError {
            status: 409,
            reason: "ORDER_KEYS_UNAVAILABLE".to_string(),
            message: "Không thể truy xuất danh sách khóa của đơn cũ".to_string(),
            retry_after_secs: None,
        }),
        "rate_limit_429" => Some(MockOrderFault::HttpError {
            status: 429,
            reason: "RATE_LIMITED".to_string(),
            message: "Vượt hạn mức tốc độ 1.200 req/giây".to_string(),
            retry_after_secs: Some(2),
        }),
        _ => None,
    }
}

pub fn parse_refund_fault(code: &str) -> Option<MockRefundFault> {
    match code.trim().to_ascii_lowercase().as_str() {
        "fail_before_record_500" => Some(MockRefundFault::FailBeforeRecord500),
        "fail_after_record_500" => Some(MockRefundFault::FailAfterRecord500),
        "refund_changed" => Some(MockRefundFault::HttpError {
            status: 409,
            reason: "REFUND_CHANGED".to_string(),
            message: "Mức dùng token hoặc số tiền hoàn vừa thay đổi, vui lòng báo giá lại".to_string(),
        }),
        "refund_unavailable" => Some(MockRefundFault::HttpError {
            status: 409,
            reason: "REFUND_UNAVAILABLE".to_string(),
            message: "Khóa không còn đủ điều kiện hoàn tiền".to_string(),
        }),
        "refund_conflict" => Some(MockRefundFault::HttpError {
            status: 409,
            reason: "REFUND_CONFLICT".to_string(),
            message: "Yêu cầu hoàn tiền bị xung đột với request_id gốc".to_string(),
        }),
        "refund_disabled" => Some(MockRefundFault::HttpError {
            status: 403,
            reason: "REFUND_DISABLED".to_string(),
            message: "Tính năng hoàn tiền đang tắt trên tài khoản CTV".to_string(),
        }),
        _ => None,
    }
}

pub type SharedMockResellState = Arc<RwLock<MockResellData>>;

#[derive(Clone)]
pub struct MockResellServer {
    pub base_url: String,
    pub state: SharedMockResellState,
}

pub async fn spawn_mock_resell_server(expected_token: impl Into<String>) -> MockResellServer {
    let state: SharedMockResellState = Arc::new(RwLock::new(MockResellData::new(expected_token)));
    let app = build_mock_router(state.clone());
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind mock resell server");
    let addr = listener.local_addr().expect("mock local_addr");
    tokio::spawn(async move {
        if let Err(err) = axum::serve(listener, app).await {
            tracing::error!(error = %err, "Mock Resell server terminated");
        }
    });

    MockResellServer {
        base_url: format!("http://{addr}/api/v1/resell-api"),
        state,
    }
}

pub fn build_mock_router(state: SharedMockResellState) -> Router {
    let api = Router::new()
        .route("/balance", get(mock_get_balance))
        .route("/products", get(mock_list_products))
        .route("/products/{product_id}", get(mock_get_product))
        .route("/products/{product_id}/quote", post(mock_quote_product))
        .route("/orders", post(mock_create_order).get(mock_list_orders))
        .route(
            "/orders/by-request/{request_id}/payment-status",
            get(mock_payment_status_by_request),
        )
        .route(
            "/orders/by-request/{request_id}",
            get(mock_get_order_by_request),
        )
        .route(
            "/orders/{id}/payment-status",
            get(mock_payment_status_by_id),
        )
        .route("/orders/{id}", get(mock_get_order_by_id))
        .route("/wallet/transactions", get(mock_list_wallet_transactions))
        .route("/keys", get(mock_list_keys))
        .route("/keys/{key_id}", get(mock_get_key_quote))
        .route("/refunds", post(mock_create_refund).get(mock_list_refunds))
        .with_state(state.clone());

    let control = Router::new()
        .route("/state", get(ctrl_get_state))
        .route("/order-fault", post(ctrl_order_fault))
        .route("/refund-fault", post(ctrl_refund_fault))
        .route("/balance", post(ctrl_set_balance))
        .route("/product", post(ctrl_update_product))
        .route("/orders/{id}/gone", post(ctrl_toggle_gone))
        .route("/refunds/{id}/review", post(ctrl_review_refund))
        .route("/reset", post(ctrl_reset))
        .with_state(state);

    Router::new()
        .nest("/api/v1/resell-api", api)
        .nest("/_mock", control)
}

#[derive(Debug, Deserialize)]
struct CtrlFaultBody {
    fault: String,
}

#[derive(Debug, Deserialize)]
struct CtrlBalanceBody {
    balance_usd: f64,
}

#[derive(Debug, Deserialize)]
struct CtrlProductBody {
    product_id: String,
    wholesale_vnd: Option<i64>,
    stock: Option<i64>,
    enabled: Option<bool>,
    available: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct CtrlGoneBody {
    gone: bool,
}

#[derive(Debug, Deserialize)]
struct CtrlReviewBody {
    action: String,
    reject_reason: Option<String>,
}

async fn ctrl_get_state(State(state): State<SharedMockResellState>) -> Response {
    let data = state.read().await;
    (StatusCode::OK, Json(data.snapshot("/api/v1/resell-api"))).into_response()
}

async fn ctrl_order_fault(
    State(state): State<SharedMockResellState>,
    Json(body): Json<CtrlFaultBody>,
) -> Response {
    let mut data = state.write().await;
    if body.fault.eq_ignore_ascii_case("clear") {
        data.order_faults.clear();
    } else if let Some(f) = parse_order_fault(&body.fault) {
        data.order_faults.push_back(f);
    } else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Mã lỗi đơn hàng không hợp lệ" })),
        )
            .into_response();
    }
    (StatusCode::OK, Json(data.snapshot("/api/v1/resell-api"))).into_response()
}

async fn ctrl_refund_fault(
    State(state): State<SharedMockResellState>,
    Json(body): Json<CtrlFaultBody>,
) -> Response {
    let mut data = state.write().await;
    if body.fault.eq_ignore_ascii_case("clear") {
        data.refund_faults.clear();
    } else if let Some(f) = parse_refund_fault(&body.fault) {
        data.refund_faults.push_back(f);
    } else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Mã lỗi hoàn tiền không hợp lệ" })),
        )
            .into_response();
    }
    (StatusCode::OK, Json(data.snapshot("/api/v1/resell-api"))).into_response()
}

async fn ctrl_set_balance(
    State(state): State<SharedMockResellState>,
    Json(body): Json<CtrlBalanceBody>,
) -> Response {
    if !body.balance_usd.is_finite() || body.balance_usd < 0.0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "balance_usd phải >= 0" })),
        )
            .into_response();
    }
    let mut data = state.write().await;
    data.balance_usd = round8(body.balance_usd);
    (StatusCode::OK, Json(data.snapshot("/api/v1/resell-api"))).into_response()
}

async fn ctrl_update_product(
    State(state): State<SharedMockResellState>,
    Json(body): Json<CtrlProductBody>,
) -> Response {
    let mut data = state.write().await;
    let Some(prod) = data
        .products
        .iter_mut()
        .find(|p| p.canonical_id() == body.product_id)
    else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Không tìm thấy gói khóa" })),
        )
            .into_response();
    };
    if let Some(w) = body.wholesale_vnd {
        if w > 0 {
            prod.wholesale_vnd = w;
        }
    }
    if let Some(s) = body.stock {
        prod.stock = s.max(0);
        if body.available.is_none() {
            prod.available = prod.stock > 0;
        }
    }
    if let Some(e) = body.enabled {
        prod.enabled = e;
    }
    if let Some(a) = body.available {
        prod.available = a;
    }
    (StatusCode::OK, Json(data.snapshot("/api/v1/resell-api"))).into_response()
}

async fn ctrl_toggle_gone(
    State(state): State<SharedMockResellState>,
    Path(id): Path<String>,
    Json(body): Json<CtrlGoneBody>,
) -> Response {
    let mut data = state.write().await;
    let req_id = data
        .orders
        .iter()
        .find(|o| o.id == id || o.request_id == id)
        .map(|o| (o.id.clone(), o.request_id.clone()));
    if body.gone {
        data.gone_orders.insert(id.clone());
        if let Some((oid, rid)) = req_id {
            data.gone_orders.insert(oid);
            data.gone_orders.insert(rid);
        }
    } else {
        data.gone_orders.remove(&id);
        if let Some((oid, rid)) = req_id {
            data.gone_orders.remove(&oid);
            data.gone_orders.remove(&rid);
        }
    }
    (StatusCode::OK, Json(data.snapshot("/api/v1/resell-api"))).into_response()
}

async fn ctrl_review_refund(
    State(state): State<SharedMockResellState>,
    Path(id): Path<String>,
    Json(body): Json<CtrlReviewBody>,
) -> Response {
    let approve = match body.action.trim().to_ascii_lowercase().as_str() {
        "approve" => true,
        "reject" => false,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "action phải là approve hoặc reject" })),
            )
                .into_response();
        }
    };
    let mut data = state.write().await;
    match data.resolve_pending_refund(&id, approve, body.reject_reason) {
        Ok(item) => (
            StatusCode::OK,
            Json(json!({
                "refund": item,
                "state": data.snapshot("/api/v1/resell-api")
            })),
        )
            .into_response(),
        Err(msg) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    }
}

async fn ctrl_reset(State(state): State<SharedMockResellState>) -> Response {
    let mut data = state.write().await;
    data.reset();
    (StatusCode::OK, Json(data.snapshot("/api/v1/resell-api"))).into_response()
}

fn check_auth(headers: &HeaderMap, expected_token: &str) -> Result<(), Response> {
    let provided = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let expected = format!("Bearer {expected_token}");
    if provided != expected {
        return Err(err_resp(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Token CTV không hợp lệ",
            None,
        ));
    }
    Ok(())
}

fn ok_resp(data: Value) -> Response {
    (
        StatusCode::OK,
        Json(json!({
            "code": 0,
            "reason": null,
            "message": "ok",
            "data": data
        })),
    )
        .into_response()
}

fn err_resp(status: StatusCode, reason: &str, message: &str, data: Option<Value>) -> Response {
    (
        status,
        Json(json!({
            "code": status.as_u16(),
            "reason": reason,
            "message": message,
            "data": data
        })),
    )
        .into_response()
}

async fn mock_get_balance(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    let bal = ResellBalance {
        balance_usd: round8(data.balance_usd),
        balance_vnd: data.balance_vnd(),
        rate_vnd: data.rate_vnd,
        topup_url: data.topup_url.clone(),
    };
    ok_resp(serde_json::to_value(bal).unwrap())
}

async fn mock_list_products(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    ok_resp(json!({ "products": data.products }))
}

async fn mock_get_product(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Path(product_id): Path<String>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    match data
        .products
        .iter()
        .find(|p| p.id == product_id || p.product_id.as_deref() == Some(product_id.as_str()))
    {
        Some(product) => ok_resp(json!({ "product": product })),
        None => err_resp(
            StatusCode::NOT_FOUND,
            "PRODUCT_NOT_FOUND",
            "Không tìm thấy sản phẩm",
            None,
        ),
    }
}

#[derive(Deserialize)]
struct MockQuoteBody {
    quantity: i64,
}

async fn mock_quote_product(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Path(product_id): Path<String>,
    Json(body): Json<MockQuoteBody>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    let Some(product) = data
        .products
        .iter()
        .find(|p| p.id == product_id || p.product_id.as_deref() == Some(product_id.as_str()))
    else {
        return err_resp(
            StatusCode::NOT_FOUND,
            "PRODUCT_NOT_FOUND",
            "Không tìm thấy sản phẩm",
            None,
        );
    };

    let cap = product.max_quantity.clamp(0, 100);
    if body.quantity < 1 || body.quantity > cap {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "INVALID_QUANTITY",
            "Số lượng không hợp lệ",
            None,
        );
    }

    let total_vnd = product.wholesale_vnd.saturating_mul(body.quantity);
    let debit_usd = round8(total_vnd as f64 / data.rate_vnd as f64);

    let (can_buy, reason, shortfall_usd) = if !product.enabled || !product.available {
        (false, Some("PRODUCT_UNAVAILABLE".to_string()), None)
    } else if product.stock < body.quantity {
        (false, Some("OUT_OF_STOCK".to_string()), None)
    } else if debit_usd > data.balance_usd + 1e-9 {
        (
            false,
            Some("INSUFFICIENT_BALANCE".to_string()),
            Some(round8((debit_usd - data.balance_usd).max(0.0))),
        )
    } else {
        (true, None, None)
    };

    let quote = ResellQuoteResponse {
        can_buy,
        product: ResellQuoteProduct {
            id: Some(product.id.clone()),
            millions: Some(product.millions),
            validity_days: Some(product.validity_days),
            wholesale_vnd: product.wholesale_vnd,
            retail_vnd: Some(product.retail_vnd),
        },
        total_vnd,
        debit_usd,
        reason,
        shortfall_usd,
    };

    ok_resp(serde_json::to_value(quote).unwrap())
}

async fn mock_create_order(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Json(body): Json<ResellCreateOrderRequest>,
) -> Response {
    let mut data = state.write().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }

    let idemp = headers
        .get("Idempotency-Key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if idemp != body.request_id {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "IDEMPOTENCY_KEY_MISMATCH",
            "Header Idempotency-Key phải khớp với request_id",
            None,
        );
    }

    data.post_orders_calls.push(body.clone());

    if let Some(fault) = data.order_faults.pop_front() {
        match fault {
            MockOrderFault::FailBeforeDebit500 => {
                return err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "UPSTREAM_INTERNAL_ERROR",
                    "Mô phỏng lỗi 500 trước khi ghi nhận đơn",
                    None,
                );
            }
            MockOrderFault::HttpError {
                status,
                reason,
                message,
                retry_after_secs,
            } => {
                let code = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST);
                let mut resp = err_resp(code, &reason, &message, None);
                if let Some(secs) = retry_after_secs {
                    if let Ok(hv) = HeaderValue::from_str(&secs.to_string()) {
                        resp.headers_mut().insert("Retry-After", hv);
                    }
                }
                return resp;
            }
            MockOrderFault::FailAfterDebit500 => {
                // Execute order creation cleanly first, then return 500!
                match execute_mock_order_creation(&mut data, &body) {
                    Ok(_) => {
                        return err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "UPSTREAM_TIMEOUT_AFTER_DEBIT",
                            "Mô phỏng ngắt kết nối / 500 ngay sau khi trừ tiền ví",
                            None,
                        );
                    }
                    Err(resp) => return resp,
                }
            }
            MockOrderFault::TruncatedBodyAfterDebit => {
                match execute_mock_order_creation(&mut data, &body) {
                    Ok(_) => {
                        return (
                            StatusCode::OK,
                            [(axum::http::header::CONTENT_TYPE, "application/json")],
                            "{\"code\":0,\"data\":{\"id\":\"truncated",
                        )
                            .into_response();
                    }
                    Err(resp) => return resp,
                }
            }
        }
    }

    match execute_mock_order_creation(&mut data, &body) {
        Ok(order) => ok_resp(serde_json::to_value(order).unwrap()),
        Err(resp) => resp,
    }
}

fn execute_mock_order_creation(
    data: &mut MockResellData,
    body: &ResellCreateOrderRequest,
) -> Result<ResellOrderResponse, Response> {
    // Idempotency check by request_id
    if let Some(existing) = data.orders.iter().find(|o| o.request_id == body.request_id) {
        if existing.millions == body.millions
            && existing.validity_days == body.validity_days
            && existing.quantity == body.quantity
            && existing.wholesale_vnd == body.wholesale_vnd
        {
            return Ok(stored_order_to_response(existing));
        }
        return Err(err_resp(
            StatusCode::CONFLICT,
            "ORDER_CONFLICT",
            "request_id đã tồn tại với tham số đơn hàng khác",
            None,
        ));
    }

    let prod_idx = data
        .products
        .iter()
        .position(|p| p.millions == body.millions && p.validity_days == body.validity_days)
        .ok_or_else(|| {
            err_resp(
                StatusCode::BAD_REQUEST,
                "PRODUCT_UNAVAILABLE",
                "Gói sản phẩm không tồn tại hoặc đã ngừng bán",
                None,
            )
        })?;

    let product = data.products[prod_idx].clone();
    if !product.enabled || !product.available {
        return Err(err_resp(
            StatusCode::CONFLICT,
            "PRODUCT_UNAVAILABLE",
            "Gói sản phẩm hiện không khả dụng",
            None,
        ));
    }

    let cap = product.max_quantity.clamp(0, 100);
    if body.quantity < 1 || body.quantity > cap {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "INVALID_QUANTITY",
            "Số lượng đặt mua vượt giới hạn cho phép",
            None,
        ));
    }

    if product.wholesale_vnd != body.wholesale_vnd {
        return Err(err_resp(
            StatusCode::CONFLICT,
            "PRICE_CHANGED",
            "Giá nhập của gói khóa đã thay đổi, vui lòng báo giá lại",
            Some(json!({ "current_wholesale_vnd": product.wholesale_vnd })),
        ));
    }

    if product.stock < body.quantity {
        return Err(err_resp(
            StatusCode::CONFLICT,
            "OUT_OF_STOCK",
            "Kho nhà cung cấp không đủ số lượng khóa",
            Some(json!({ "stock": product.stock })),
        ));
    }

    let total_vnd = body.wholesale_vnd.saturating_mul(body.quantity);
    let debited_usd = round8(total_vnd as f64 / data.rate_vnd as f64);
    if debited_usd > data.balance_usd + 1e-9 {
        let shortfall = round8((debited_usd - data.balance_usd).max(0.0));
        return Err(err_resp(
            StatusCode::PAYMENT_REQUIRED,
            "INSUFFICIENT_BALANCE",
            "Số dư ví CTV không đủ để thanh toán đơn hàng",
            Some(json!({ "shortfall_usd": shortfall })),
        ));
    }

    // Debit balance & reduce stock
    data.balance_usd = round8((data.balance_usd - debited_usd).max(0.0));
    data.products[prod_idx].stock -= body.quantity;

    let order_id = new_uuid_v4();
    let now = Utc::now().to_rfc3339();
    let unit_usd = round8(body.wholesale_vnd as f64 / data.rate_vnd as f64);
    let mut generated_keys = Vec::with_capacity(body.quantity as usize);

    for _ in 0..body.quantity {
        let raw_uuid = new_uuid_v4().replace('-', "");
        let suffix = raw_uuid[raw_uuid.len() - 4..].to_ascii_uppercase();
        let raw_key = format!("sk-mock-{}-{}", &raw_uuid[..12], suffix);
        let masked = mask_api_key(&raw_key);
        let key_id = data.next_key_id_counter.to_string();
        data.next_key_id_counter += 1;

        data.keys.insert(
            0,
            MockStoredKey {
                key_id,
                order_id: order_id.clone(),
                raw_key: raw_key.clone(),
                masked_key: masked,
                status: "unused".to_string(),
                tokens_used: 0,
                token_limit: body.millions * 1_000_000,
                original_wholesale_vnd: body.wholesale_vnd,
                original_debited_usd: unit_usd,
                mode: "auto".to_string(),
                modified: false,
                redeem_topup_tokens: 0,
                pending_id: None,
                created_at: now.clone(),
            },
        );
        generated_keys.push(raw_key);
    }

    let stored = MockStoredOrder {
        id: order_id.clone(),
        request_id: body.request_id.clone(),
        millions: body.millions,
        validity_days: body.validity_days,
        quantity: body.quantity,
        wholesale_vnd: body.wholesale_vnd,
        debited_usd,
        keys: generated_keys,
        payment_status: "paid".to_string(),
        refunded_count: 0,
        refunded_vnd: 0,
        created_at: now.clone(),
    };

    data.wallet_transactions.insert(
        0,
        ResellWalletTransaction {
            id: new_uuid_v4(),
            tx_type: "resell_purchase".to_string(),
            order_id: Some(order_id),
            amount_usd: -debited_usd,
            amount_vnd: -total_vnd,
            balance_after_usd: data.balance_usd,
            description: format!(
                "Mua {} khóa GPT {}M / {} ngày",
                body.quantity, body.millions, body.validity_days
            ),
            created_at: now,
        },
    );

    let resp = stored_order_to_response(&stored);
    data.orders.insert(0, stored);
    Ok(resp)
}

fn stored_order_to_response(o: &MockStoredOrder) -> ResellOrderResponse {
    ResellOrderResponse {
        id: o.id.clone(),
        request_id: o.request_id.clone(),
        millions: o.millions,
        validity_days: o.validity_days,
        quantity: o.quantity,
        wholesale_vnd: o.wholesale_vnd,
        debited_usd: o.debited_usd,
        keys: o.keys.clone(),
        payment_status: Some(o.payment_status.clone()),
        refunded_count: o.refunded_count,
        refunded_vnd: o.refunded_vnd,
        created_at: Some(o.created_at.clone()),
    }
}

async fn mock_payment_status_by_request(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Path(request_id): Path<String>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    match data.orders.iter().find(|o| o.request_id == request_id) {
        Some(o) => ok_resp(
            serde_json::to_value(ResellOrderPaymentStatus {
                id: o.id.clone(),
                request_id: o.request_id.clone(),
                payment_status: o.payment_status.clone(),
                debited_usd: Some(o.debited_usd),
                refunded_count: o.refunded_count,
                refunded_vnd: o.refunded_vnd,
            })
            .unwrap(),
        ),
        None => err_resp(
            StatusCode::NOT_FOUND,
            "ORDER_NOT_FOUND",
            "Không tìm thấy đơn hàng với request_id này",
            None,
        ),
    }
}

async fn mock_payment_status_by_id(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    match data.orders.iter().find(|o| o.id == id) {
        Some(o) => ok_resp(
            serde_json::to_value(ResellOrderPaymentStatus {
                id: o.id.clone(),
                request_id: o.request_id.clone(),
                payment_status: o.payment_status.clone(),
                debited_usd: Some(o.debited_usd),
                refunded_count: o.refunded_count,
                refunded_vnd: o.refunded_vnd,
            })
            .unwrap(),
        ),
        None => err_resp(
            StatusCode::NOT_FOUND,
            "ORDER_NOT_FOUND",
            "Không tìm thấy đơn hàng",
            None,
        ),
    }
}

async fn mock_get_order_by_request(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Path(request_id): Path<String>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    let Some(o) = data.orders.iter().find(|o| o.request_id == request_id) else {
        return err_resp(
            StatusCode::NOT_FOUND,
            "ORDER_NOT_FOUND",
            "Không tìm thấy đơn hàng",
            None,
        );
    };
    if data.gone_orders.contains(&o.request_id) || data.gone_orders.contains(&o.id) {
        return err_resp(
            StatusCode::GONE,
            "ORDER_KEYS_GONE",
            "Khóa của đơn hàng này không còn khả dụng để tự động giao (HTTP 410)",
            None,
        );
    }
    ok_resp(serde_json::to_value(stored_order_to_response(o)).unwrap())
}

async fn mock_get_order_by_id(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    let Some(o) = data.orders.iter().find(|o| o.id == id) else {
        return err_resp(
            StatusCode::NOT_FOUND,
            "ORDER_NOT_FOUND",
            "Không tìm thấy đơn hàng",
            None,
        );
    };
    if data.gone_orders.contains(&o.id) || data.gone_orders.contains(&o.request_id) {
        return err_resp(
            StatusCode::GONE,
            "ORDER_KEYS_GONE",
            "Khóa của đơn hàng này không còn khả dụng để tự động giao (HTTP 410)",
            None,
        );
    }
    ok_resp(serde_json::to_value(stored_order_to_response(o)).unwrap())
}

#[derive(Deserialize)]
struct PageQuery {
    #[serde(default = "default_page")]
    page: i64,
}

fn default_page() -> i64 {
    1
}

async fn mock_list_orders(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Query(q): Query<PageQuery>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    let page = q.page.max(1);
    let page_size = 20_i64;
    let total = data.orders.len() as i64;
    let start = ((page - 1) * page_size) as usize;
    let items: Vec<ResellSupplierOrderItem> = data
        .orders
        .iter()
        .skip(start)
        .take(page_size as usize)
        .map(|o| ResellSupplierOrderItem {
            id: o.id.clone(),
            request_id: o.request_id.clone(),
            millions: o.millions,
            validity_days: o.validity_days,
            quantity: o.quantity,
            wholesale_vnd: o.wholesale_vnd,
            debited_usd: o.debited_usd,
            payment_status: o.payment_status.clone(),
            refunded_count: o.refunded_count,
            refunded_vnd: o.refunded_vnd,
            created_at: o.created_at.clone(),
        })
        .collect();

    ok_resp(
        serde_json::to_value(ResellPaginated {
            items,
            total,
            page,
            page_size,
        })
        .unwrap(),
    )
}

async fn mock_list_wallet_transactions(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Query(q): Query<PageQuery>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    let page = q.page.max(1);
    let page_size = 20_i64;
    let total = data.wallet_transactions.len() as i64;
    let start = ((page - 1) * page_size) as usize;
    let items = data
        .wallet_transactions
        .iter()
        .skip(start)
        .take(page_size as usize)
        .cloned()
        .collect();

    ok_resp(
        serde_json::to_value(ResellPaginated {
            items,
            total,
            page,
            page_size,
        })
        .unwrap(),
    )
}

#[derive(Deserialize)]
struct KeysOrRefundsQuery {
    #[serde(default = "default_page")]
    page: i64,
    #[serde(default)]
    status: String,
    #[serde(default)]
    search: String,
}

async fn mock_list_keys(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Query(q): Query<KeysOrRefundsQuery>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    let status = match validate_key_status(&q.status) {
        Ok(s) => s,
        Err(_) => {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_STATUS",
                "Trạng thái lọc khóa không hợp lệ",
                None,
            );
        }
    };
    let search = match validate_key_or_refund_search(&q.search) {
        Ok(s) => s,
        Err(_) => {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_SEARCH",
                "Chỉ chấp nhận tìm kiếm theo 4 ký tự cuối hoặc mã UUID đơn hàng",
                None,
            );
        }
    };

    // Compute summary over all keys
    let mut summary = ResellKeysSummary {
        total_keys: data.keys.len() as i64,
        refundable_count: 0,
        refundable_vnd: 0,
        refunded_count: 0,
        refunded_vnd: 0,
        pending_count: 0,
    };

    let all_items: Vec<ResellKeyItem> = data.keys.iter().map(|k| k.to_quote_item()).collect();
    for item in &all_items {
        if item.eligible {
            summary.refundable_count += 1;
            summary.refundable_vnd += item.refund_vnd;
        }
        if item.status == "refunded" {
            summary.refunded_count += 1;
        }
        if item.status == "pending" {
            summary.pending_count += 1;
        }
    }
    summary.refunded_vnd = data
        .refunds
        .iter()
        .filter(|r| r.status == "approved")
        .map(|r| r.amount_vnd)
        .sum();

    let search_lower = search.to_ascii_lowercase();
    let filtered: Vec<ResellKeyItem> = all_items
        .into_iter()
        .filter(|item| status == "all" || item.status == status)
        .filter(|item| {
            if search_lower.is_empty() {
                true
            } else if search_lower.len() == 4 {
                item.masked_key
                    .to_ascii_lowercase()
                    .ends_with(&search_lower)
            } else {
                item.order_id.to_ascii_lowercase() == search_lower
            }
        })
        .collect();

    let page = q.page.max(1);
    let page_size = 20_i64;
    let total = filtered.len() as i64;
    let start = ((page - 1) * page_size) as usize;
    let items: Vec<ResellKeyItem> = filtered
        .into_iter()
        .skip(start)
        .take(page_size as usize)
        .collect();

    ok_resp(
        serde_json::to_value(ResellKeysListData {
            items,
            total,
            page,
            page_size,
            summary,
        })
        .unwrap(),
    )
}

async fn mock_get_key_quote(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Path(key_id): Path<String>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    match data.keys.iter().find(|k| k.key_id == key_id) {
        Some(k) => ok_resp(serde_json::to_value(k.to_quote_item()).unwrap()),
        None => err_resp(
            StatusCode::NOT_FOUND,
            "RESELL_KEY_NOT_FOUND",
            "Không tìm thấy khóa theo key_id",
            None,
        ),
    }
}

async fn mock_create_refund(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Json(body): Json<ResellCreateRefundRequest>,
) -> Response {
    let mut data = state.write().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }
    let idemp = headers
        .get("Idempotency-Key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if idemp != body.request_id {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "IDEMPOTENCY_KEY_MISMATCH",
            "Header Idempotency-Key phải khớp với request_id",
            None,
        );
    }

    if validate_refund_reason(&body.reason).is_err() {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "INVALID_REFUND_REASON",
            "Lý do hoàn tiền không hợp lệ",
            None,
        );
    }

    data.post_refunds_calls.push(body.clone());

    if let Some(fault) = data.refund_faults.pop_front() {
        match fault {
            MockRefundFault::FailBeforeRecord500 => {
                return err_resp(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "UPSTREAM_INTERNAL_ERROR",
                    "Mô phỏng lỗi 500 trước khi ghi nhận yêu cầu hoàn tiền",
                    None,
                );
            }
            MockRefundFault::HttpError {
                status,
                reason,
                message,
            } => {
                let code = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST);
                return err_resp(code, &reason, &message, None);
            }
            MockRefundFault::FailAfterRecord500 => {
                match execute_mock_refund_creation(&mut data, &body) {
                    Ok(_) => {
                        return err_resp(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "UPSTREAM_INTERRUPTED_AFTER_REFUND",
                            "Mô phỏng ngắt kết nối ngay sau khi xử lý hoàn tiền",
                            None,
                        );
                    }
                    Err(resp) => return resp,
                }
            }
        }
    }

    match execute_mock_refund_creation(&mut data, &body) {
        Ok(item) => ok_resp(serde_json::to_value(item).unwrap()),
        Err(resp) => resp,
    }
}

fn execute_mock_refund_creation(
    data: &mut MockResellData,
    body: &ResellCreateRefundRequest,
) -> Result<ResellRefundItem, Response> {
    // Idempotency check on request_id
    if let Some(existing_payload) = data.refund_payloads_by_request.get(&body.request_id) {
        if existing_payload.key_id == body.key_id
            && existing_payload.expected_tokens_used == body.expected_tokens_used
            && existing_payload.expected_refund_vnd == body.expected_refund_vnd
            && existing_payload.expected_mode == body.expected_mode
            && existing_payload.reason == body.reason
        {
            if let Some(existing_refund) =
                data.refunds.iter().find(|r| r.request_id == body.request_id)
            {
                return Ok(existing_refund.clone());
            }
        }
        return Err(err_resp(
            StatusCode::CONFLICT,
            "REFUND_CONFLICT",
            "request_id hoàn tiền đã được sử dụng với dữ liệu khác",
            None,
        ));
    }

    let key_idx = data
        .keys
        .iter()
        .position(|k| k.key_id == body.key_id)
        .ok_or_else(|| {
            err_resp(
                StatusCode::NOT_FOUND,
                "RESELL_KEY_NOT_FOUND",
                "Không tìm thấy khóa cần hoàn tiền",
                None,
            )
        })?;

    let quote = data.keys[key_idx].to_quote_item();

    if quote.mode == "disabled" {
        return Err(err_resp(
            StatusCode::FORBIDDEN,
            "REFUND_DISABLED",
            "Chức năng hoàn tiền đang bị tắt cho khóa này",
            None,
        ));
    }

    if quote.status == "refunded"
        || quote.status == "pending"
        || quote.status == "unavailable"
        || quote.status == "expired"
        || quote.modified
        || quote.redeem_topup_tokens > 0
    {
        return Err(err_resp(
            StatusCode::CONFLICT,
            "REFUND_UNAVAILABLE",
            "Khóa không đủ điều kiện hoàn tiền ở trạng thái hiện tại",
            Some(serde_json::to_value(&quote).unwrap()),
        ));
    }

    if body.expected_tokens_used != quote.tokens_used
        || body.expected_refund_vnd != quote.refund_vnd
        || body.expected_mode != quote.mode
    {
        return Err(err_resp(
            StatusCode::CONFLICT,
            "REFUND_CHANGED",
            "Báo giá hoàn tiền đã thay đổi do khóa vừa phát sinh thêm sử dụng hoặc đổi chế độ duyệt",
            Some(serde_json::to_value(&quote).unwrap()),
        ));
    }

    if !quote.eligible {
        return Err(err_resp(
            StatusCode::CONFLICT,
            "REFUND_UNAVAILABLE",
            "Khóa không còn số dư khả dụng để hoàn tiền",
            Some(serde_json::to_value(&quote).unwrap()),
        ));
    }

    let refund_id = new_uuid_v4();
    let now = Utc::now().to_rfc3339();

    let (status, reject_reason) = if quote.mode == "auto" {
        // Automatic revocation & immediate credit
        data.keys[key_idx].status = "refunded".to_string();
        data.keys[key_idx].pending_id = None;
        data.balance_usd = round8(data.balance_usd + quote.refund_usd);

        if let Some(ord) = data.orders.iter_mut().find(|o| o.id == quote.order_id) {
            ord.refunded_count += 1;
            ord.refunded_vnd += quote.refund_vnd;
        }

        data.wallet_transactions.insert(
            0,
            ResellWalletTransaction {
                id: new_uuid_v4(),
                tx_type: "resell_refund".to_string(),
                order_id: Some(quote.order_id.clone()),
                amount_usd: quote.refund_usd,
                amount_vnd: quote.refund_vnd,
                balance_after_usd: data.balance_usd,
                description: format!("Hoàn tiền khóa {}", quote.masked_key),
                created_at: now.clone(),
            },
        );

        ("approved".to_string(), None)
    } else if data.reject_next_review_refund {
        data.reject_next_review_refund = false;
        (
            "rejected".to_string(),
            Some("Yêu cầu hoàn tiền không được quản trị nhà cung cấp chấp thuận".to_string()),
        )
    } else {
        data.keys[key_idx].status = "pending".to_string();
        data.keys[key_idx].pending_id = Some(refund_id.clone());
        ("pending".to_string(), None)
    };

    let item = ResellRefundItem {
        refund_id,
        request_id: body.request_id.clone(),
        key_id: quote.key_id,
        order_id: quote.order_id,
        masked_key: quote.masked_key,
        status,
        mode: quote.mode,
        amount_vnd: quote.refund_vnd,
        amount_usd: quote.refund_usd,
        reason: body.reason.clone(),
        reject_reason,
        created_at: now.clone(),
        updated_at: Some(now),
    };

    data.refund_payloads_by_request
        .insert(body.request_id.clone(), body.clone());
    data.refunds.insert(0, item.clone());

    Ok(item)
}

async fn mock_list_refunds(
    State(state): State<SharedMockResellState>,
    headers: HeaderMap,
    Query(q): Query<KeysOrRefundsQuery>,
) -> Response {
    let data = state.read().await;
    if let Err(r) = check_auth(&headers, &data.expected_token) {
        return r;
    }

    let status = match validate_refund_status(&q.status) {
        Ok(s) => s,
        Err(_) => {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_STATUS",
                "Trạng thái lọc hoàn tiền không hợp lệ",
                None,
            );
        }
    };
    let search = match validate_key_or_refund_search(&q.search) {
        Ok(s) => s,
        Err(_) => {
            return err_resp(
                StatusCode::BAD_REQUEST,
                "INVALID_SEARCH",
                "Chỉ chấp nhận 4 ký tự cuối, UUID đơn hàng hoặc UUID hoàn tiền",
                None,
            );
        }
    };

    let search_lower = search.to_ascii_lowercase();
    let filtered: Vec<ResellRefundItem> = data
        .refunds
        .iter()
        .filter(|r| status == "all" || r.status == status)
        .filter(|r| {
            if search_lower.is_empty() {
                true
            } else if search_lower.len() == 4 {
                r.masked_key.to_ascii_lowercase().ends_with(&search_lower)
            } else {
                r.order_id.to_ascii_lowercase() == search_lower
                    || r.refund_id.to_ascii_lowercase() == search_lower
                    || r.request_id.to_ascii_lowercase() == search_lower
            }
        })
        .cloned()
        .collect();

    let page = q.page.max(1);
    let page_size = 20_i64;
    let total = filtered.len() as i64;
    let start = ((page - 1) * page_size) as usize;
    let items: Vec<ResellRefundItem> = filtered
        .into_iter()
        .skip(start)
        .take(page_size as usize)
        .collect();

    ok_resp(
        serde_json::to_value(ResellPaginated {
            items,
            total,
            page,
            page_size,
        })
        .unwrap(),
    )
}
