use std::collections::HashMap;

use axum::http::StatusCode;
use chrono::Utc;
use serde::Deserialize;
use serde_json::json;
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::error::AppError;
use crate::models::{
    deserialize_string_id, AdminRefundRecordDto, AdminRefundsListResponse,
    ResellCreateRefundRequest, ResellRefundItem,
};
use crate::resell_client::ResellApiError;
use crate::validation::{
    new_uuid_v4, redact_sensitive, validate_key_id, validate_key_or_refund_search,
    validate_refund_reason, validate_refund_status,
};
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct AdminCreateRefundInput {
    #[serde(deserialize_with = "deserialize_string_id")]
    pub key_id: String,
    pub expected_tokens_used: i64,
    pub expected_refund_vnd: i64,
    pub expected_mode: String,
    pub reason: String,
    #[serde(default)]
    pub confirmed: bool,
    #[serde(default)]
    pub request_id: Option<String>,
}

#[derive(Debug, Clone)]
struct LocalRefundRow {
    request_id: String,
    key_id: String,
    supplier_refund_id: Option<String>,
    supplier_order_id: Option<String>,
    masked_key: Option<String>,
    expected_tokens_used: i64,
    expected_refund_vnd: i64,
    expected_mode: String,
    reason: String,
    status: String,
    actual_mode: Option<String>,
    amount_vnd: Option<i64>,
    amount_usd: Option<f64>,
    reject_reason: Option<String>,
    last_error_reason: Option<String>,
    attempts: i64,
    wallet_tx_id: Option<String>,
    wallet_reconciled: bool,
    order_refunded_count: Option<i64>,
    order_refunded_vnd: Option<i64>,
    created_at: String,
    updated_at: String,
}

impl LocalRefundRow {
    fn from_row(r: &sqlx::sqlite::SqliteRow) -> Self {
        let reconciled_int: i64 = r.get("wallet_reconciled");
        Self {
            request_id: r.get("request_id"),
            key_id: r.get("key_id"),
            supplier_refund_id: r.get("supplier_refund_id"),
            supplier_order_id: r.get("supplier_order_id"),
            masked_key: r.get("masked_key"),
            expected_tokens_used: r.get("expected_tokens_used"),
            expected_refund_vnd: r.get("expected_refund_vnd"),
            expected_mode: r.get("expected_mode"),
            reason: r.get("reason"),
            status: r.get("status"),
            actual_mode: r.get("actual_mode"),
            amount_vnd: r.get("amount_vnd"),
            amount_usd: r.get("amount_usd"),
            reject_reason: r.get("reject_reason"),
            last_error_reason: r.get("last_error_reason"),
            attempts: r.get("attempts"),
            wallet_tx_id: r.get("wallet_tx_id"),
            wallet_reconciled: reconciled_int != 0,
            order_refunded_count: r.get("order_refunded_count"),
            order_refunded_vnd: r.get("order_refunded_vnd"),
            created_at: r.get("created_at"),
            updated_at: r.get("updated_at"),
        }
    }

    fn to_dto(&self) -> AdminRefundRecordDto {
        AdminRefundRecordDto {
            refund_id: self.supplier_refund_id.clone(),
            request_id: self.request_id.clone(),
            key_id: self.key_id.clone(),
            order_id: self.supplier_order_id.clone(),
            masked_key: self.masked_key.clone(),
            status: self.status.clone(),
            mode: self
                .actual_mode
                .clone()
                .unwrap_or_else(|| self.expected_mode.clone()),
            amount_vnd: self.amount_vnd.unwrap_or(self.expected_refund_vnd),
            amount_usd: self.amount_usd.unwrap_or(0.0),
            reason: self.reason.clone(),
            reject_reason: self.reject_reason.clone(),
            last_error_reason: self.last_error_reason.clone(),
            wallet_reconciled: self.wallet_reconciled,
            wallet_tx_id: self.wallet_tx_id.clone(),
            order_refunded_count: self.order_refunded_count,
            order_refunded_vnd: self.order_refunded_vnd,
            created_at: self.created_at.clone(),
            updated_at: Some(self.updated_at.clone()),
        }
    }
}

/// Admin-only refund submission:
/// - Requires explicit `confirmed: true` (otherwise rejects with 400 and ZERO upstream calls)
/// - Validates `key_id`, `reason` (1..=300 chars, no full key), `expected_mode`
/// - Persists lowercase hyphenated UUID v4 `request_id` BEFORE sending `POST /refunds`
/// - Handles `409 REFUND_CHANGED`, `409 REFUND_UNAVAILABLE`, `409 REFUND_CONFLICT`,
///   `403 REFUND_DISABLED`, `404 RESELL_KEY_NOT_FOUND`, `404 REFUND_NOT_FOUND`
/// - Reconciles approved refunds against `resell_refund` wallet tx + order `refunded_count`/`refunded_vnd`
pub async fn submit_admin_refund(
    state: &AppState,
    admin_user_id: &str,
    input: AdminCreateRefundInput,
) -> Result<AdminRefundRecordDto, AppError> {
    if !input.confirmed {
        return Err(AppError::bad_request(
            "REFUND_CONFIRMATION_REQUIRED",
            "Bạn phải xác nhận rõ ràng (confirmed: true) trước khi gửi yêu cầu hoàn tiền",
        ));
    }

    let key_id = validate_key_id(&input.key_id)?;
    let reason = validate_refund_reason(&input.reason)?;
    let expected_mode = input.expected_mode.trim().to_ascii_lowercase();
    if !matches!(expected_mode.as_str(), "auto" | "review" | "disabled") {
        return Err(AppError::bad_request(
            "INVALID_REFUND_MODE",
            "Chế độ hoàn tiền expected_mode phải là auto, review hoặc disabled",
        ));
    }

    let request_id = match input.request_id.as_deref().map(str::trim) {
        Some(raw) if !raw.is_empty() => {
            let parsed = Uuid::parse_str(raw).map_err(|_| {
                AppError::bad_request(
                    "INVALID_REQUEST_ID",
                    "request_id phải là UUID v4 hợp lệ dạng chữ thường có gạch nối",
                )
            })?;
            parsed.hyphenated().to_string().to_ascii_lowercase()
        }
        _ => new_uuid_v4(),
    };

    // Check if request_id already persisted locally (idempotency & conflict detection)
    if let Some(existing) = load_local_refund(&state.db, &request_id).await? {
        let same_payload = existing.key_id == key_id
            && existing.expected_tokens_used == input.expected_tokens_used
            && existing.expected_refund_vnd == input.expected_refund_vnd
            && existing.expected_mode == expected_mode
            && existing.reason == reason;

        if !same_payload {
            return Err(AppError::conflict(
                "REFUND_CONFLICT",
                "request_id đã tồn tại với nội dung hoàn tiền khác",
                None,
            ));
        }

        if matches!(existing.status.as_str(), "pending" | "approved" | "rejected") {
            return Ok(existing.to_dto());
        }

        // If it was `pending_reconciliation`, run recovery using the exact same UUID & payload
        return reconcile_admin_refund(state, &request_id).await;
    }

    // Persist BEFORE calling upstream `POST /refunds`
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"
        INSERT INTO refund_requests (
            request_id, admin_user_id, key_id,
            expected_tokens_used, expected_refund_vnd, expected_mode,
            reason, status, attempts, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'submitting', 1, ?, ?)
        "#,
    )
    .bind(&request_id)
    .bind(admin_user_id)
    .bind(&key_id)
    .bind(input.expected_tokens_used)
    .bind(input.expected_refund_vnd)
    .bind(&expected_mode)
    .bind(&reason)
    .bind(&now)
    .bind(&now)
    .execute(&state.db)
    .await?;

    let upstream_req = ResellCreateRefundRequest {
        request_id: request_id.clone(),
        key_id,
        expected_tokens_used: input.expected_tokens_used,
        expected_refund_vnd: input.expected_refund_vnd,
        expected_mode,
        reason,
    };

    execute_upstream_refund_call(state, &upstream_req).await
}

async fn execute_upstream_refund_call(
    state: &AppState,
    upstream_req: &ResellCreateRefundRequest,
) -> Result<AdminRefundRecordDto, AppError> {
    match state.resell.create_refund(upstream_req).await {
        Ok(item) => {
            persist_upstream_refund_result(&state.db, &upstream_req.request_id, &item).await?;
            if item.status == "approved" {
                let _ = reconcile_approved_refund_ledger(state, &upstream_req.request_id, &item)
                    .await;
            }
            let updated = load_local_refund(&state.db, &upstream_req.request_id)
                .await?
                .ok_or_else(|| AppError::internal("Không đọc lại được bản ghi hoàn tiền"))?;
            Ok(updated.to_dto())
        }
        Err(err) if err.is_ambiguous_interruption() => {
            let now = Utc::now().to_rfc3339();
            sqlx::query(
                r#"
                UPDATE refund_requests
                SET status = 'pending_reconciliation',
                    last_error_reason = ?,
                    last_error_message = ?,
                    updated_at = ?
                WHERE request_id = ?
                "#,
            )
            .bind(err.reason_code())
            .bind(redact_sensitive(&err.to_string()))
            .bind(&now)
            .bind(&upstream_req.request_id)
            .execute(&state.db)
            .await?;

            Err(AppError::Upstream {
                status: StatusCode::BAD_GATEWAY,
                reason: "REFUND_PENDING_RECONCILIATION".to_string(),
                message: "Yêu cầu hoàn tiền bị gián đoạn kết nối. Vui lòng đối soát lại theo cùng mã request_id.".to_string(),
                details: Some(json!({
                    "request_id": upstream_req.request_id,
                    "status": "pending_reconciliation"
                })),
            })
        }
        Err(ResellApiError::ApiError {
            status,
            code,
            reason,
            message,
            data,
        }) => {
            let local_status = if reason == "REFUND_CHANGED" {
                "changed"
            } else {
                "failed"
            };
            let now = Utc::now().to_rfc3339();
            sqlx::query(
                r#"
                UPDATE refund_requests
                SET status = ?,
                    last_error_reason = ?,
                    last_error_message = ?,
                    updated_at = ?
                WHERE request_id = ?
                "#,
            )
            .bind(local_status)
            .bind(&reason)
            .bind(redact_sensitive(&message))
            .bind(&now)
            .bind(&upstream_req.request_id)
            .execute(&state.db)
            .await?;

            Err(ResellApiError::ApiError {
                status,
                code,
                reason,
                message,
                data,
            }
            .into_app_error())
        }
        Err(other) => {
            let now = Utc::now().to_rfc3339();
            sqlx::query(
                r#"
                UPDATE refund_requests
                SET status = 'pending_reconciliation',
                    last_error_reason = ?,
                    last_error_message = ?,
                    updated_at = ?
                WHERE request_id = ?
                "#,
            )
            .bind(other.reason_code())
            .bind(redact_sensitive(&other.to_string()))
            .bind(&now)
            .bind(&upstream_req.request_id)
            .execute(&state.db)
            .await?;

            Err(other.into_app_error())
        }
    }
}

async fn persist_upstream_refund_result(
    pool: &SqlitePool,
    request_id: &str,
    item: &ResellRefundItem,
) -> Result<(), AppError> {
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"
        UPDATE refund_requests
        SET supplier_refund_id = ?,
            supplier_order_id = ?,
            masked_key = ?,
            status = ?,
            actual_mode = ?,
            amount_vnd = ?,
            amount_usd = ?,
            reject_reason = ?,
            last_error_reason = NULL,
            last_error_message = NULL,
            updated_at = ?
        WHERE request_id = ?
        "#,
    )
    .bind(&item.refund_id)
    .bind(&item.order_id)
    .bind(&item.masked_key)
    .bind(&item.status)
    .bind(&item.mode)
    .bind(item.amount_vnd)
    .bind(item.amount_usd)
    .bind(&item.reject_reason)
    .bind(&now)
    .bind(request_id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Reconciles an approved refund against:
/// 1. `GET /wallet/transactions` looking for `type == "resell_refund"` with matching `order_id`
/// 2. `GET /orders/{order_id}/payment-status` reading updated `refunded_count` and `refunded_vnd`
///
/// Updates both `refund_requests` and local `orders` table.
async fn reconcile_approved_refund_ledger(
    state: &AppState,
    request_id: &str,
    item: &ResellRefundItem,
) -> Result<(), AppError> {
    let mut wallet_tx_id: Option<String> = None;
    let mut wallet_reconciled = false;

    if let Ok(txs) = state.resell.list_wallet_transactions(1).await {
        if let Some(matched) = txs.items.iter().find(|t| {
            t.tx_type == "resell_refund"
                && t.order_id.as_deref() == Some(item.order_id.as_str())
                && (t.amount_vnd == item.amount_vnd
                    || (t.amount_usd - item.amount_usd).abs() < 1e-6)
        }) {
            wallet_tx_id = Some(matched.id.clone());
            wallet_reconciled = true;
        }
    }

    let mut order_refunded_count: Option<i64> = None;
    let mut order_refunded_vnd: Option<i64> = None;

    if let Ok(ps) = state
        .resell
        .get_order_payment_status_by_id(&item.order_id)
        .await
    {
        order_refunded_count = Some(ps.refunded_count);
        order_refunded_vnd = Some(ps.refunded_vnd);

        let now = Utc::now().to_rfc3339();
        let _ = sqlx::query(
            r#"
            UPDATE orders
            SET refunded_count = ?,
                refunded_vnd = ?,
                updated_at = ?
            WHERE supplier_order_id = ?
            "#,
        )
        .bind(ps.refunded_count)
        .bind(ps.refunded_vnd)
        .bind(&now)
        .bind(&item.order_id)
        .execute(&state.db)
        .await;
    }

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"
        UPDATE refund_requests
        SET wallet_tx_id = COALESCE(?, wallet_tx_id),
            wallet_reconciled = CASE WHEN ? THEN 1 ELSE wallet_reconciled END,
            order_refunded_count = COALESCE(?, order_refunded_count),
            order_refunded_vnd = COALESCE(?, order_refunded_vnd),
            updated_at = ?
        WHERE request_id = ?
        "#,
    )
    .bind(&wallet_tx_id)
    .bind(wallet_reconciled)
    .bind(order_refunded_count)
    .bind(order_refunded_vnd)
    .bind(&now)
    .bind(request_id)
    .execute(&state.db)
    .await?;

    Ok(())
}

/// Recovers an interrupted refund OR reconciles an existing refund's status & ledger.
/// - Checks upstream `/refunds` by `request_id` (and `refund_id` if present).
/// - If already recorded on upstream: syncs status & reconciles wallet/order ledger (ZERO duplicate retry!).
/// - If NOT found on upstream AND local row is `pending_reconciliation`: safely retries `POST /refunds`
///   using the EXACT SAME UUID `request_id` and persisted payload (bounded by `max_purchase_retries`).
pub async fn reconcile_admin_refund(
    state: &AppState,
    id_or_request_id: &str,
) -> Result<AdminRefundRecordDto, AppError> {
    let trimmed = id_or_request_id.trim().to_ascii_lowercase();
    let local = load_local_refund_by_request_or_supplier(&state.db, &trimmed).await?;

    // Step 1: Search upstream refunds list to see if upstream already recorded this refund
    let search_uuid = local
        .as_ref()
        .map(|l| l.request_id.clone())
        .unwrap_or_else(|| trimmed.clone());

    let mut found_upstream: Option<ResellRefundItem> = None;

    if Uuid::parse_str(&search_uuid).is_ok() {
        if let Ok(list) = state.resell.list_refunds(1, "all", &search_uuid).await {
            found_upstream = list
                .items
                .into_iter()
                .find(|r| r.request_id == search_uuid || r.refund_id == trimmed);
        }
    }

    if found_upstream.is_none() {
        // Fallback scan page 1 (covers cases where upstream search indexes refund_id/order_id rather than request_id)
        if let Ok(list) = state.resell.list_refunds(1, "all", "").await {
            found_upstream = list.items.into_iter().find(|r| {
                r.request_id == search_uuid
                    || r.refund_id == trimmed
                    || local
                        .as_ref()
                        .and_then(|l| l.supplier_refund_id.as_deref())
                        == Some(r.refund_id.as_str())
            });
        }
    }

    if let Some(upstream_item) = found_upstream {
        if let Some(ref local_row) = local {
            persist_upstream_refund_result(&state.db, &local_row.request_id, &upstream_item)
                .await?;
            if upstream_item.status == "approved" {
                let _ = reconcile_approved_refund_ledger(
                    state,
                    &local_row.request_id,
                    &upstream_item,
                )
                .await;
            }
            let updated = load_local_refund(&state.db, &local_row.request_id)
                .await?
                .ok_or_else(|| AppError::internal("Không thể tải lại bản ghi hoàn tiền"))?;
            return Ok(updated.to_dto());
        } else {
            // Pre-seeded upstream refund without a local row — reconcile live against wallet & order status
            let mut wallet_tx_id = None;
            let mut wallet_reconciled = false;
            let mut order_refunded_count = None;
            let mut order_refunded_vnd = None;

            if upstream_item.status == "approved" {
                if let Ok(txs) = state.resell.list_wallet_transactions(1).await {
                    if let Some(matched) = txs.items.iter().find(|t| {
                        t.tx_type == "resell_refund"
                            && t.order_id.as_deref() == Some(upstream_item.order_id.as_str())
                    }) {
                        wallet_tx_id = Some(matched.id.clone());
                        wallet_reconciled = true;
                    }
                }
                if let Ok(ps) = state
                    .resell
                    .get_order_payment_status_by_id(&upstream_item.order_id)
                    .await
                {
                    order_refunded_count = Some(ps.refunded_count);
                    order_refunded_vnd = Some(ps.refunded_vnd);
                }
            }

            return Ok(AdminRefundRecordDto {
                refund_id: Some(upstream_item.refund_id),
                request_id: upstream_item.request_id,
                key_id: upstream_item.key_id,
                order_id: Some(upstream_item.order_id),
                masked_key: Some(upstream_item.masked_key),
                status: upstream_item.status,
                mode: upstream_item.mode,
                amount_vnd: upstream_item.amount_vnd,
                amount_usd: upstream_item.amount_usd,
                reason: upstream_item.reason,
                reject_reason: upstream_item.reject_reason,
                last_error_reason: None,
                wallet_reconciled,
                wallet_tx_id,
                order_refunded_count,
                order_refunded_vnd,
                created_at: upstream_item.created_at,
                updated_at: upstream_item.updated_at,
            });
        }
    }

    // Step 2: Not found on upstream -> retry ONLY if locally `pending_reconciliation` with exact same UUID & payload
    let Some(local_row) = local else {
        return Err(AppError::not_found(
            "REFUND_NOT_FOUND",
            "Không tìm thấy yêu cầu hoàn tiền trên hệ thống hoặc nhà cung cấp",
        ));
    };

    if local_row.status != "pending_reconciliation" {
        return Ok(local_row.to_dto());
    }

    if local_row.attempts >= state.config.max_purchase_retries as i64 {
        return Err(AppError::conflict(
            "MAX_REFUND_RETRIES_EXCEEDED",
            "Đã vượt số lần thử lại tối đa cho yêu cầu hoàn tiền này",
            None,
        ));
    }

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE refund_requests SET attempts = attempts + 1, status = 'submitting', updated_at = ? WHERE request_id = ?",
    )
    .bind(&now)
    .bind(&local_row.request_id)
    .execute(&state.db)
    .await?;

    let retry_req = ResellCreateRefundRequest {
        request_id: local_row.request_id.clone(),
        key_id: local_row.key_id.clone(),
        expected_tokens_used: local_row.expected_tokens_used,
        expected_refund_vnd: local_row.expected_refund_vnd,
        expected_mode: local_row.expected_mode.clone(),
        reason: local_row.reason.clone(),
    };

    execute_upstream_refund_call(state, &retry_req).await
}

pub async fn list_admin_refunds(
    state: &AppState,
    page: i64,
    status: &str,
    search: &str,
) -> Result<AdminRefundsListResponse, AppError> {
    let valid_status = validate_refund_status(status)?;
    let valid_search = validate_key_or_refund_search(search)?;

    let upstream = state
        .resell
        .list_refunds(page, &valid_status, &valid_search)
        .await
        .map_err(|e| e.into_app_error())?;

    // Load local refund rows to enrich reconciliation metadata
    let local_rows = load_all_local_refunds(&state.db).await?;
    let mut local_by_req: HashMap<String, LocalRefundRow> = HashMap::new();
    for lr in &local_rows {
        local_by_req.insert(lr.request_id.clone(), lr.clone());
    }

    // Fetch wallet transactions page 1 to show live `resell_refund` reconciliation for pre-seeded items too
    let wallet_txs = state
        .resell
        .list_wallet_transactions(1)
        .await
        .map(|p| p.items)
        .unwrap_or_default();

    let mut items: Vec<AdminRefundRecordDto> = Vec::new();
    let mut seen_req_ids = std::collections::HashSet::new();

    // Include local `pending_reconciliation` entries at top of page 1 when matching filter
    if page <= 1 && (valid_status == "all" || valid_status == "pending") {
        let search_lower = valid_search.to_ascii_lowercase();
        for lr in &local_rows {
            if lr.status == "pending_reconciliation" {
                let matches = search_lower.is_empty()
                    || lr.request_id == search_lower
                    || lr
                        .masked_key
                        .as_deref()
                        .map(|m| m.to_ascii_lowercase().ends_with(&search_lower))
                        .unwrap_or(false);
                if matches {
                    seen_req_ids.insert(lr.request_id.clone());
                    items.push(lr.to_dto());
                }
            }
        }
    }

    for up in upstream.items {
        if !seen_req_ids.insert(up.request_id.clone()) {
            continue;
        }
        let local = local_by_req.get(&up.request_id);
        let mut wallet_reconciled = local.map(|l| l.wallet_reconciled).unwrap_or(false);
        let mut wallet_tx_id = local.and_then(|l| l.wallet_tx_id.clone());
        let order_refunded_count = local.and_then(|l| l.order_refunded_count);
        let order_refunded_vnd = local.and_then(|l| l.order_refunded_vnd);

        if up.status == "approved" && !wallet_reconciled {
            if let Some(tx) = wallet_txs.iter().find(|t| {
                t.tx_type == "resell_refund" && t.order_id.as_deref() == Some(up.order_id.as_str())
            }) {
                wallet_reconciled = true;
                wallet_tx_id = Some(tx.id.clone());
            }
        }

        items.push(AdminRefundRecordDto {
            refund_id: Some(up.refund_id),
            request_id: up.request_id,
            key_id: up.key_id,
            order_id: Some(up.order_id),
            masked_key: Some(up.masked_key),
            status: up.status,
            mode: up.mode,
            amount_vnd: up.amount_vnd,
            amount_usd: up.amount_usd,
            reason: up.reason,
            reject_reason: up.reject_reason,
            last_error_reason: local.and_then(|l| l.last_error_reason.clone()),
            wallet_reconciled,
            wallet_tx_id,
            order_refunded_count,
            order_refunded_vnd,
            created_at: up.created_at,
            updated_at: up.updated_at,
        });
    }

    let total = upstream.total.max(items.len() as i64);
    Ok(AdminRefundsListResponse {
        items,
        total,
        page: upstream.page,
        page_size: upstream.page_size,
    })
}

async fn load_local_refund(
    pool: &SqlitePool,
    request_id: &str,
) -> Result<Option<LocalRefundRow>, AppError> {
    let row = sqlx::query("SELECT * FROM refund_requests WHERE request_id = ?")
        .bind(request_id)
        .fetch_optional(pool)
        .await?;
    Ok(row.map(|r| LocalRefundRow::from_row(&r)))
}

async fn load_local_refund_by_request_or_supplier(
    pool: &SqlitePool,
    id: &str,
) -> Result<Option<LocalRefundRow>, AppError> {
    let row = sqlx::query(
        "SELECT * FROM refund_requests WHERE request_id = ? OR supplier_refund_id = ? LIMIT 1",
    )
    .bind(id)
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|r| LocalRefundRow::from_row(&r)))
}

async fn load_all_local_refunds(pool: &SqlitePool) -> Result<Vec<LocalRefundRow>, AppError> {
    let rows = sqlx::query("SELECT * FROM refund_requests ORDER BY created_at DESC LIMIT 200")
        .fetch_all(pool)
        .await?;
    Ok(rows.iter().map(LocalRefundRow::from_row).collect())
}
