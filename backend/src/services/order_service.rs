use std::collections::HashMap;
use std::time::Duration;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};

use crate::config::GPT_BASE_URL;
use crate::error::AppError;
use crate::models::{
    AdminOrderDto, AdminProductDto, CustomerOrderDto, CustomerProductDto, OrderKeyDto,
    ResellCreateOrderRequest, ResellKeyItem, ResellOrderResponse, ResellProduct,
};
use crate::resell_client::ResellApiError;
use crate::validation::{mask_api_key, new_uuid_v4, redact_sensitive, validate_quantity};
use crate::AppState;

#[derive(Debug, Clone)]
pub struct OrderRow {
    pub id: String,
    pub order_code: String,
    pub buyer_user_id: String,
    pub product_id: String,
    pub product_name: String,
    pub request_id: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub wholesale_vnd: i64,
    pub unit_retail_vnd: i64,
    pub retail_total_vnd: i64,
    pub status: String,
    pub payment_tx_id: Option<String>,
    pub paid_amount_vnd: Option<i64>,
    pub paid_at: Option<String>,
    pub supplier_order_id: Option<String>,
    pub debited_usd: Option<f64>,
    pub purchase_attempts: i64,
    pub last_error_reason: Option<String>,
    pub last_error_message: Option<String>,
    pub retry_after_at: Option<String>,
    pub refunded_count: i64,
    pub refunded_vnd: i64,
    pub delivered_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl OrderRow {
    pub fn from_row(r: &sqlx::sqlite::SqliteRow) -> Self {
        Self {
            id: r.get("id"),
            order_code: r.get("order_code"),
            buyer_user_id: r.get("buyer_user_id"),
            product_id: r.get("product_id"),
            product_name: r.get("product_name"),
            request_id: r.get("request_id"),
            millions: r.get("millions"),
            validity_days: r.get("validity_days"),
            quantity: r.get("quantity"),
            wholesale_vnd: r.get("wholesale_vnd"),
            unit_retail_vnd: r.get("unit_retail_vnd"),
            retail_total_vnd: r.get("retail_total_vnd"),
            status: r.get("status"),
            payment_tx_id: r.get("payment_tx_id"),
            paid_amount_vnd: r.get("paid_amount_vnd"),
            paid_at: r.get("paid_at"),
            supplier_order_id: r.get("supplier_order_id"),
            debited_usd: r.get("debited_usd"),
            purchase_attempts: r.get("purchase_attempts"),
            last_error_reason: r.get("last_error_reason"),
            last_error_message: r.get("last_error_message"),
            retry_after_at: r.get("retry_after_at"),
            refunded_count: r.get("refunded_count"),
            refunded_vnd: r.get("refunded_vnd"),
            delivered_at: r.get("delivered_at"),
            created_at: r.get("created_at"),
            updated_at: r.get("updated_at"),
        }
    }

    pub fn to_upstream_create_request(&self) -> ResellCreateOrderRequest {
        ResellCreateOrderRequest {
            request_id: self.request_id.clone(),
            millions: self.millions,
            validity_days: self.validity_days,
            quantity: self.quantity,
            wholesale_vnd: self.wholesale_vnd,
        }
    }
}

pub async fn load_pricing_overrides(pool: &SqlitePool) -> Result<HashMap<String, i64>, AppError> {
    let rows = sqlx::query("SELECT product_id, custom_retail_vnd FROM product_pricing")
        .fetch_all(pool)
        .await?;
    let mut map = HashMap::with_capacity(rows.len());
    for row in rows {
        let pid: String = row.get("product_id");
        let price: i64 = row.get("custom_retail_vnd");
        map.insert(pid, price);
    }
    Ok(map)
}

pub fn effective_retail_price(product: &ResellProduct, overrides: &HashMap<String, i64>) -> i64 {
    let cid = product.canonical_id();
    overrides
        .get(&cid)
        .or_else(|| overrides.get(&product.id))
        .copied()
        .unwrap_or(product.retail_vnd)
}

pub fn to_customer_product_dto(
    product: &ResellProduct,
    overrides: &HashMap<String, i64>,
) -> CustomerProductDto {
    let cid = product.canonical_id();
    CustomerProductDto {
        id: cid.clone(),
        product_id: cid,
        name: product.name.clone(),
        description: product.description.clone(),
        millions: product.millions,
        validity_days: product.validity_days,
        stock: product.stock,
        enabled: product.enabled,
        available: product.available,
        max_quantity: product.effective_max_quantity(),
        retail_vnd: effective_retail_price(product, overrides),
    }
}

pub fn to_admin_product_dto(
    product: &ResellProduct,
    overrides: &HashMap<String, i64>,
) -> AdminProductDto {
    let cid = product.canonical_id();
    let custom_retail_vnd = overrides
        .get(&cid)
        .or_else(|| overrides.get(&product.id))
        .copied();
    let retail_vnd = custom_retail_vnd.unwrap_or(product.retail_vnd);
    let margin_vnd = retail_vnd - product.wholesale_vnd;
    let margin_percent = if retail_vnd > 0 {
        ((margin_vnd as f64 / retail_vnd as f64) * 10000.0).round() / 100.0
    } else {
        0.0
    };

    AdminProductDto {
        id: cid.clone(),
        product_id: cid,
        name: product.name.clone(),
        description: product.description.clone(),
        millions: product.millions,
        validity_days: product.validity_days,
        stock: product.stock,
        enabled: product.enabled,
        available: product.available,
        max_quantity: product.effective_max_quantity(),
        wholesale_vnd: product.wholesale_vnd,
        supplier_retail_vnd: product.retail_vnd,
        custom_retail_vnd,
        retail_vnd,
        margin_vnd,
        margin_percent,
    }
}

#[derive(Debug, Deserialize)]
pub struct CheckoutItemInput {
    pub product_id: String,
    pub quantity: i64,
}

#[derive(Debug, Deserialize)]
pub struct CheckoutRequest {
    #[serde(default)]
    pub items: Option<Vec<CheckoutItemInput>>,
    #[serde(default)]
    pub use_cart: Option<bool>,
}

/// Persists shop orders (with all 5 upstream purchase fields, `UNIQUE(order_code)`, and `UNIQUE(request_id)`)
/// strictly BEFORE payment webhook or any `POST /orders` call.
pub async fn create_checkout_orders(
    state: &AppState,
    buyer_user_id: &str,
    req: CheckoutRequest,
) -> Result<Vec<CustomerOrderDto>, AppError> {
    let use_cart = req.use_cart.unwrap_or(false)
        || req.items.as_ref().map(|v| v.is_empty()).unwrap_or(true);

    let items: Vec<CheckoutItemInput> = if let Some(explicit) = req.items.filter(|v| !v.is_empty())
    {
        explicit
    } else {
        let rows = sqlx::query(
            "SELECT product_id, quantity FROM cart_items WHERE user_id = ? ORDER BY updated_at ASC",
        )
        .bind(buyer_user_id)
        .fetch_all(&state.db)
        .await?;
        rows.into_iter()
            .map(|r| CheckoutItemInput {
                product_id: r.get("product_id"),
                quantity: r.get("quantity"),
            })
            .collect()
    };

    if items.is_empty() {
        return Err(AppError::bad_request(
            "EMPTY_CHECKOUT",
            "Giỏ hàng đang trống, vui lòng chọn gói khóa trước khi đặt hàng",
        ));
    }

    let overrides = load_pricing_overrides(&state.db).await?;
    let mut created = Vec::with_capacity(items.len());

    for item in &items {
        let product = state
            .resell
            .get_product(&item.product_id)
            .await
            .map_err(|e| e.into_app_error())?;

        if !product.enabled || !product.available {
            return Err(AppError::conflict(
                "PRODUCT_UNAVAILABLE",
                "Gói khóa hiện đang tạm ngưng bán hoặc không khả dụng",
                None,
            ));
        }

        let qty = validate_quantity(item.quantity, product.max_quantity)?;

        // Always fetch a fresh quote before checkout!
        let quote = state
            .resell
            .quote_product(&product.canonical_id(), qty)
            .await
            .map_err(|e| e.into_app_error())?;

        if !quote.can_buy {
            let reason = quote
                .reason
                .clone()
                .unwrap_or_else(|| "QUOTE_UNAVAILABLE".to_string());
            let customer_msg = match reason.as_str() {
                "OUT_OF_STOCK" => "Số lượng kho không đủ cho yêu cầu này",
                "PRODUCT_UNAVAILABLE" => "Gói khóa tạm ngừng cung cấp",
                "INSUFFICIENT_BALANCE" => {
                    "Hệ thống tạm thời chưa thể xử lý đơn hàng, vui lòng liên hệ quản trị viên"
                }
                _ => "Không thể tạo đơn hàng với báo giá hiện tại",
            };
            return Err(AppError::conflict(reason, customer_msg, None));
        }

        let unit_retail_vnd = effective_retail_price(&product, &overrides);
        let retail_total_vnd = unit_retail_vnd.saturating_mul(qty);
        let now = Utc::now();
        let now_str = now.to_rfc3339();
        let id = new_uuid_v4();
        let request_id = new_uuid_v4(); // lowercase hyphenated UUID v4 persisted BEFORE POST /orders
        let suffix = &new_uuid_v4().replace('-', "")[..8].to_ascii_uppercase();
        let order_code = format!("ORD-{}-{suffix}", now.format("%Y%m%d"));

        sqlx::query(
            r#"
            INSERT INTO orders (
                id, order_code, buyer_user_id, product_id, product_name,
                request_id, millions, validity_days, quantity, wholesale_vnd,
                unit_retail_vnd, retail_total_vnd, status,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', ?, ?)
            "#,
        )
        .bind(&id)
        .bind(&order_code)
        .bind(buyer_user_id)
        .bind(product.canonical_id())
        .bind(&product.name)
        .bind(&request_id)
        .bind(product.millions)
        .bind(product.validity_days)
        .bind(qty)
        .bind(quote.product.wholesale_vnd)
        .bind(unit_retail_vnd)
        .bind(retail_total_vnd)
        .bind(&now_str)
        .bind(&now_str)
        .execute(&state.db)
        .await?;

        let row = get_order_row_by_code(&state.db, &order_code).await?;
        created.push(to_customer_order_dto(&state.db, &row, false).await?);
    }

    if use_cart {
        sqlx::query("DELETE FROM cart_items WHERE user_id = ?")
            .bind(buyer_user_id)
            .execute(&state.db)
            .await?;
    }

    Ok(created)
}

#[derive(Debug, Deserialize, Serialize)]
pub struct PaymentWebhookPayload {
    pub order_code: String,
    pub paid_amount_vnd: i64,
    pub buyer_user_id: String,
    pub provider_tx_id: String,
}

#[derive(Debug, Serialize)]
pub struct PaymentWebhookResult {
    pub processed: bool,
    pub idempotent_duplicate: bool,
    pub order_code: String,
    pub status: String,
    pub last_error_reason: Option<String>,
}

/// Processes a signature-verified payment webhook with strict exact matching on
/// `order_code`, `paid_amount_vnd == retail_total_vnd`, and `buyer_user_id`, plus
/// atomic single-flight protection so duplicate/concurrent webhooks trigger at most ONE `POST /orders`.
pub async fn process_verified_payment_webhook(
    state: &AppState,
    payload: PaymentWebhookPayload,
) -> Result<PaymentWebhookResult, AppError> {
    if payload.provider_tx_id.trim().is_empty() {
        return Err(AppError::bad_request(
            "INVALID_TX_ID",
            "Mã giao dịch thanh toán không hợp lệ",
        ));
    }

    let order = get_order_row_by_code(&state.db, &payload.order_code).await?;

    if order.buyer_user_id != payload.buyer_user_id {
        return Err(AppError::bad_request(
            "BUYER_MISMATCH",
            "Thông tin người mua trên webhook không khớp với đơn hàng",
        ));
    }

    if order.retail_total_vnd != payload.paid_amount_vnd {
        return Err(AppError::bad_request(
            "AMOUNT_MISMATCH",
            "Số tiền thanh toán không khớp chính xác với giá trị đơn hàng",
        ));
    }

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"
        INSERT OR IGNORE INTO payment_webhooks
            (order_code, provider_tx_id, paid_amount_vnd, buyer_user_id, received_at)
        VALUES (?, ?, ?, ?, ?)
        "#,
    )
    .bind(&payload.order_code)
    .bind(&payload.provider_tx_id)
    .bind(payload.paid_amount_vnd)
    .bind(&payload.buyer_user_id)
    .bind(&now)
    .execute(&state.db)
    .await?;

    // Atomic state transition: ONLY ONE concurrent caller can transition `awaiting_payment` -> `processing_purchase`!
    let claim = sqlx::query(
        r#"
        UPDATE orders
        SET status = 'processing_purchase',
            payment_tx_id = ?,
            paid_amount_vnd = ?,
            paid_at = ?,
            updated_at = ?
        WHERE order_code = ? AND status = 'awaiting_payment'
        "#,
    )
    .bind(&payload.provider_tx_id)
    .bind(payload.paid_amount_vnd)
    .bind(&now)
    .bind(&now)
    .bind(&payload.order_code)
    .execute(&state.db)
    .await?;

    if claim.rows_affected() == 0 {
        // Already claimed or processed by another webhook request -> do NOT call POST /orders again!
        let latest = get_order_row_by_code(&state.db, &payload.order_code).await?;
        return Ok(PaymentWebhookResult {
            processed: false,
            idempotent_duplicate: true,
            order_code: latest.order_code,
            status: latest.status,
            last_error_reason: latest.last_error_reason,
        });
    }

    let updated = execute_upstream_purchase(state, &payload.order_code).await?;
    Ok(PaymentWebhookResult {
        processed: true,
        idempotent_duplicate: false,
        order_code: updated.order_code,
        status: updated.status,
        last_error_reason: updated.last_error_reason,
    })
}

/// Calls upstream `POST /orders` using the exact 5 persisted fields and handles
/// response verification, HTTP 429 Retry-After, HTTP 410, 5xx/disconnect, and terminal error reasons.
pub async fn execute_upstream_purchase(
    state: &AppState,
    order_code: &str,
) -> Result<OrderRow, AppError> {
    let order = get_order_row_by_code(&state.db, order_code).await?;
    let req = order.to_upstream_create_request();

    // Increment attempt counter before outgoing call
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "UPDATE orders SET purchase_attempts = purchase_attempts + 1, updated_at = ? WHERE id = ?",
    )
    .bind(&now)
    .bind(&order.id)
    .execute(&state.db)
    .await?;

    let mut rate_limit_retries = 0_u8;
    loop {
        match state.resell.create_order(&req).await {
            Ok(upstream) => {
                return verify_and_deliver_order(&state.db, &order, &upstream).await;
            }
            Err(ResellApiError::RateLimited {
                retry_after_secs,
                reason,
                message,
            }) => {
                let retry_at =
                    (Utc::now() + chrono::Duration::seconds(retry_after_secs as i64)).to_rfc3339();
                set_order_error(
                    &state.db,
                    &order.id,
                    "pending_reconciliation",
                    reason.as_deref().unwrap_or("RATE_LIMITED"),
                    &message,
                    Some(&retry_at),
                )
                .await?;

                // Respect Retry-After header when short enough for inline retry
                if rate_limit_retries < 2 && retry_after_secs <= 5 {
                    rate_limit_retries += 1;
                    tokio::time::sleep(Duration::from_secs(retry_after_secs)).await;
                    continue;
                }
                return get_order_row_by_code(&state.db, order_code).await;
            }
            Err(ResellApiError::Gone { reason, message }) => {
                set_order_error(
                    &state.db,
                    &order.id,
                    "delivery_halted_gone",
                    reason.as_deref().unwrap_or("ORDER_KEYS_GONE"),
                    &message,
                    None,
                )
                .await?;
                return get_order_row_by_code(&state.db, order_code).await;
            }
            Err(err) if err.is_ambiguous_interruption() => {
                // Timeout, network disconnect, incomplete body, or 5xx -> keep `pending_reconciliation`
                set_order_error(
                    &state.db,
                    &order.id,
                    "pending_reconciliation",
                    err.reason_code(),
                    &err.to_string(),
                    None,
                )
                .await?;
                return get_order_row_by_code(&state.db, order_code).await;
            }
            Err(ResellApiError::ApiError {
                reason, message, ..
            }) => {
                let next_status = match reason.as_str() {
                    "ORDER_CONFLICT" | "ORDER_KEYS_UNAVAILABLE" => {
                        "manual_reconciliation_required"
                    }
                    "PRICE_CHANGED"
                    | "OUT_OF_STOCK"
                    | "PRODUCT_UNAVAILABLE"
                    | "INSUFFICIENT_BALANCE" => "needs_admin_action",
                    _ => "needs_admin_action",
                };
                set_order_error(&state.db, &order.id, next_status, &reason, &message, None).await?;
                return get_order_row_by_code(&state.db, order_code).await;
            }
            Err(other) => {
                set_order_error(
                    &state.db,
                    &order.id,
                    "pending_reconciliation",
                    other.reason_code(),
                    &other.to_string(),
                    None,
                )
                .await?;
                return get_order_row_by_code(&state.db, order_code).await;
            }
        }
    }
}

/// Strictly cross-checks response fields (`request_id`, `millions`, `validity_days`,
/// `quantity`, `wholesale_vnd`, `keys.len() == quantity`) BEFORE persisting keys and marking `delivered`.
async fn verify_and_deliver_order(
    pool: &SqlitePool,
    order: &OrderRow,
    upstream: &ResellOrderResponse,
) -> Result<OrderRow, AppError> {
    let fields_match = upstream.request_id == order.request_id
        && upstream.millions == order.millions
        && upstream.validity_days == order.validity_days
        && upstream.quantity == order.quantity
        && upstream.wholesale_vnd == order.wholesale_vnd
        && upstream.keys.len() as i64 == order.quantity;

    if !fields_match {
        set_order_error(
            pool,
            &order.id,
            "manual_reconciliation_required",
            "RESPONSE_FIELD_MISMATCH",
            "Dữ liệu đơn hàng hoặc số lượng khóa trả về từ nhà cung cấp không khớp yêu cầu đã lưu",
            None,
        )
        .await?;
        return get_order_row_by_code(pool, &order.order_code).await;
    }

    let now = Utc::now().to_rfc3339();
    let mut tx = pool.begin().await?;

    for (idx, raw_key) in upstream.keys.iter().enumerate() {
        let masked = mask_api_key(raw_key);
        sqlx::query(
            r#"
            INSERT OR IGNORE INTO order_keys (order_id, key_index, api_key, masked_key, created_at)
            VALUES (?, ?, ?, ?, ?)
            "#,
        )
        .bind(&order.id)
        .bind(idx as i64)
        .bind(raw_key)
        .bind(&masked)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        r#"
        UPDATE orders
        SET status = 'delivered',
            supplier_order_id = ?,
            debited_usd = ?,
            refunded_count = ?,
            refunded_vnd = ?,
            last_error_reason = NULL,
            last_error_message = NULL,
            retry_after_at = NULL,
            delivered_at = COALESCE(delivered_at, ?),
            updated_at = ?
        WHERE id = ?
        "#,
    )
    .bind(&upstream.id)
    .bind(upstream.debited_usd)
    .bind(upstream.refunded_count)
    .bind(upstream.refunded_vnd)
    .bind(&now)
    .bind(&now)
    .bind(&order.id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    get_order_row_by_code(pool, &order.order_code).await
}

/// Reconciles an order following the strict InfinityAPI Resell reconciliation rules:
/// 1. Check `GET /orders/by-request/{request_id}/payment-status` (or by supplier ID).
/// 2. If `payment_status == "paid"` -> fetch keys via `GET /orders/by-request/{request_id}` (zero double charge).
/// 3. If HTTP 410 on key read -> halt automatic delivery (`delivery_halted_gone`).
/// 4. ONLY retry `POST /orders` after waiting AND receiving exact HTTP 404 with `reason == "ORDER_NOT_FOUND"`,
///    using the exact same 5 persisted fields & UUID, capped by `max_purchase_retries`.
pub async fn reconcile_order(state: &AppState, order_code: &str) -> Result<OrderRow, AppError> {
    let order = get_order_row_by_code(&state.db, order_code).await?;

    if order.status == "awaiting_payment" {
        return Err(AppError::bad_request(
            "ORDER_NOT_PAID",
            "Đơn hàng chưa được xác nhận thanh toán, không thể gọi mua hoặc đối soát nhà cung cấp",
        ));
    }

    // Honor Retry-After if set and still in the future
    if let Some(ref retry_at_str) = order.retry_after_at {
        if let Ok(retry_at) = chrono::DateTime::parse_from_rfc3339(retry_at_str) {
            let remaining = (retry_at.with_timezone(&Utc) - Utc::now()).num_seconds();
            if remaining > 0 {
                if remaining <= 5 {
                    tokio::time::sleep(Duration::from_secs(remaining as u64)).await;
                } else {
                    return Err(AppError::TooManyRequests {
                        reason: "RATE_LIMITED".to_string(),
                        message: format!(
                            "Cần chờ hết thời gian Retry-After ({remaining} giây) trước khi đối soát lại"
                        ),
                        retry_after_secs: remaining as u64,
                    });
                }
            }
        }
    }

    let ps_res = match state
        .resell
        .get_order_payment_status_by_request(&order.request_id)
        .await
    {
        Ok(ps) => Ok(ps),
        Err(err) => {
            if let Some(ref sid) = order.supplier_order_id {
                if !matches!(
                    err,
                    ResellApiError::ApiError {
                        status: 404,
                        ref reason,
                        ..
                    } if reason == "ORDER_NOT_FOUND"
                ) {
                    state.resell.get_order_payment_status_by_id(sid).await
                } else {
                    Err(err)
                }
            } else {
                Err(err)
            }
        }
    };

    match ps_res {
        Ok(ps) => {
            let now = Utc::now().to_rfc3339();
            sqlx::query(
                r#"
                UPDATE orders
                SET supplier_order_id = ?,
                    debited_usd = COALESCE(?, debited_usd),
                    refunded_count = ?,
                    refunded_vnd = ?,
                    updated_at = ?
                WHERE id = ?
                "#,
            )
            .bind(&ps.id)
            .bind(ps.debited_usd)
            .bind(ps.refunded_count)
            .bind(ps.refunded_vnd)
            .bind(&now)
            .bind(&order.id)
            .execute(&state.db)
            .await?;

            if ps.payment_status == "paid" {
                if order.status == "delivered" {
                    return get_order_row_by_code(&state.db, order_code).await;
                }

                // Fetch keys using by-request (or fallback by supplier ID)
                let order_fetch = state.resell.get_order_by_request(&order.request_id).await;
                match order_fetch {
                    Ok(upstream_order) => {
                        return verify_and_deliver_order(&state.db, &order, &upstream_order).await;
                    }
                    Err(ResellApiError::Gone { reason, message }) => {
                        set_order_error(
                            &state.db,
                            &order.id,
                            "delivery_halted_gone",
                            reason.as_deref().unwrap_or("ORDER_KEYS_GONE"),
                            &message,
                            None,
                        )
                        .await?;
                        return get_order_row_by_code(&state.db, order_code).await;
                    }
                    Err(ResellApiError::ApiError {
                        reason, message, ..
                    }) if reason == "ORDER_KEYS_UNAVAILABLE" => {
                        set_order_error(
                            &state.db,
                            &order.id,
                            "manual_reconciliation_required",
                            &reason,
                            &message,
                            None,
                        )
                        .await?;
                        return get_order_row_by_code(&state.db, order_code).await;
                    }
                    Err(ResellApiError::RateLimited {
                        retry_after_secs,
                        reason,
                        message,
                    }) => {
                        let retry_at = (Utc::now()
                            + chrono::Duration::seconds(retry_after_secs as i64))
                        .to_rfc3339();
                        set_order_error(
                            &state.db,
                            &order.id,
                            "pending_reconciliation",
                            reason.as_deref().unwrap_or("RATE_LIMITED"),
                            &message,
                            Some(&retry_at),
                        )
                        .await?;
                        return Err(AppError::TooManyRequests {
                            reason: "RATE_LIMITED".to_string(),
                            message,
                            retry_after_secs,
                        });
                    }
                    Err(err) => {
                        set_order_error(
                            &state.db,
                            &order.id,
                            "pending_reconciliation",
                            err.reason_code(),
                            &err.to_string(),
                            None,
                        )
                        .await?;
                        return get_order_row_by_code(&state.db, order_code).await;
                    }
                }
            }

            // Payment status is still pending/unpaid on supplier side
            set_order_error(
                &state.db,
                &order.id,
                "pending_reconciliation",
                "SUPPLIER_PAYMENT_PENDING",
                &format!(
                    "Trạng thái thanh toán phía nhà cung cấp: {}",
                    ps.payment_status
                ),
                None,
            )
            .await?;
            get_order_row_by_code(&state.db, order_code).await
        }
        Err(ResellApiError::ApiError {
            status: 404,
            ref reason,
            ..
        }) if reason == "ORDER_NOT_FOUND" => {
            // ONLY retry POST /orders after confirming exact HTTP 404 ORDER_NOT_FOUND
            // and ONLY when the order is in a retryable reconciliation state (not terminal error).
            if order.status == "needs_admin_action"
                || order.status == "manual_reconciliation_required"
                || order.status == "delivery_halted_gone"
            {
                return Ok(order);
            }

            if order.purchase_attempts >= state.config.max_purchase_retries as i64 {
                set_order_error(
                    &state.db,
                    &order.id,
                    "manual_reconciliation_required",
                    "MAX_RETRIES_EXCEEDED",
                    "Đã vượt số lần thử lại tối đa cho phép sau khi xác nhận ORDER_NOT_FOUND",
                    None,
                )
                .await?;
                return get_order_row_by_code(&state.db, order_code).await;
            }

            if state.config.retry_backoff_ms > 0 {
                tokio::time::sleep(Duration::from_millis(state.config.retry_backoff_ms)).await;
            }

            execute_upstream_purchase(state, order_code).await
        }
        Err(ResellApiError::RateLimited {
            retry_after_secs,
            reason,
            message,
        }) => {
            let retry_at =
                (Utc::now() + chrono::Duration::seconds(retry_after_secs as i64)).to_rfc3339();
            set_order_error(
                &state.db,
                &order.id,
                &order.status,
                reason.as_deref().unwrap_or("RATE_LIMITED"),
                &message,
                Some(&retry_at),
            )
            .await?;
            Err(AppError::TooManyRequests {
                reason: "RATE_LIMITED".to_string(),
                message,
                retry_after_secs,
            })
        }
        Err(err) => {
            set_order_error(
                &state.db,
                &order.id,
                "pending_reconciliation",
                err.reason_code(),
                &err.to_string(),
                None,
            )
            .await?;
            get_order_row_by_code(&state.db, order_code).await
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AdminActiveKeysResponse {
    pub order_code: String,
    pub status: String,
    pub supplier_order_id: Option<String>,
    pub delivery_halted: bool,
    pub local_keys: Vec<OrderKeyDto>,
    pub upstream_active_keys: Vec<ResellKeyItem>,
    pub upstream_all_keys: Vec<ResellKeyItem>,
}

/// Admin-only inspection of remaining valid keys (especially when HTTP 410 halted customer auto-delivery).
pub async fn get_admin_order_active_keys(
    state: &AppState,
    order_code: &str,
) -> Result<AdminActiveKeysResponse, AppError> {
    let order = get_order_row_by_code(&state.db, order_code).await?;
    let local_keys = load_order_keys(&state.db, &order.id).await?;

    let mut upstream_all_keys = Vec::new();
    let mut upstream_active_keys = Vec::new();

    if let Some(ref supplier_id) = order.supplier_order_id {
        if let Ok(keys_data) = state.resell.list_keys(1, "all", supplier_id).await {
            upstream_active_keys = keys_data
                .items
                .iter()
                .filter(|k| matches!(k.status.as_str(), "unused" | "active"))
                .cloned()
                .collect();
            upstream_all_keys = keys_data.items;
        }
    }

    Ok(AdminActiveKeysResponse {
        order_code: order.order_code,
        delivery_halted: order.status == "delivery_halted_gone",
        status: order.status,
        supplier_order_id: order.supplier_order_id,
        local_keys,
        upstream_active_keys,
        upstream_all_keys,
    })
}

async fn set_order_error(
    pool: &SqlitePool,
    order_id: &str,
    status: &str,
    reason: &str,
    message: &str,
    retry_after_at: Option<&str>,
) -> Result<(), AppError> {
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"
        UPDATE orders
        SET status = ?,
            last_error_reason = ?,
            last_error_message = ?,
            retry_after_at = ?,
            updated_at = ?
        WHERE id = ?
        "#,
    )
    .bind(status)
    .bind(reason)
    .bind(redact_sensitive(message))
    .bind(retry_after_at)
    .bind(&now)
    .bind(order_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn get_order_row_by_code(
    pool: &SqlitePool,
    order_code: &str,
) -> Result<OrderRow, AppError> {
    let row = sqlx::query("SELECT * FROM orders WHERE order_code = ?")
        .bind(order_code)
        .fetch_optional(pool)
        .await?;

    match row {
        Some(r) => Ok(OrderRow::from_row(&r)),
        None => Err(AppError::not_found(
            "ORDER_NOT_FOUND",
            "Không tìm thấy đơn hàng",
        )),
    }
}

pub async fn load_order_keys(
    pool: &SqlitePool,
    order_id: &str,
) -> Result<Vec<OrderKeyDto>, AppError> {
    let rows = sqlx::query(
        "SELECT key_index, api_key, masked_key FROM order_keys WHERE order_id = ? ORDER BY key_index ASC",
    )
    .bind(order_id)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| OrderKeyDto {
            key_index: r.get("key_index"),
            api_key: r.get("api_key"),
            masked_key: r.get("masked_key"),
        })
        .collect())
}

/// Converts an `OrderRow` into a customer-safe DTO.
/// Keys are ONLY attached when `include_keys` is true AND `status == "delivered"` (NEVER when `delivery_halted_gone`!).
pub async fn to_customer_order_dto(
    pool: &SqlitePool,
    order: &OrderRow,
    include_keys: bool,
) -> Result<CustomerOrderDto, AppError> {
    let delivery_halted = order.status == "delivery_halted_gone";
    let keys = if include_keys && order.status == "delivered" && !delivery_halted {
        Some(load_order_keys(pool, &order.id).await?)
    } else {
        None
    };

    Ok(CustomerOrderDto {
        order_code: order.order_code.clone(),
        product_id: order.product_id.clone(),
        product_name: order.product_name.clone(),
        millions: order.millions,
        validity_days: order.validity_days,
        quantity: order.quantity,
        unit_retail_vnd: order.unit_retail_vnd,
        retail_total_vnd: order.retail_total_vnd,
        status: order.status.clone(),
        delivery_halted,
        gpt_base_url: GPT_BASE_URL.to_string(),
        keys,
        paid_at: order.paid_at.clone(),
        delivered_at: order.delivered_at.clone(),
        created_at: order.created_at.clone(),
        updated_at: order.updated_at.clone(),
    })
}

pub async fn load_admin_order_dto(
    pool: &SqlitePool,
    order: &OrderRow,
) -> Result<AdminOrderDto, AppError> {
    let user_row = sqlx::query("SELECT email, full_name FROM users WHERE id = ?")
        .bind(&order.buyer_user_id)
        .fetch_optional(pool)
        .await?;

    let (buyer_email, buyer_name) = match user_row {
        Some(r) => (r.get("email"), r.get("full_name")),
        None => ("unknown".to_string(), "Không xác định".to_string()),
    };

    Ok(AdminOrderDto {
        id: order.id.clone(),
        order_code: order.order_code.clone(),
        buyer_user_id: order.buyer_user_id.clone(),
        buyer_email,
        buyer_name,
        product_id: order.product_id.clone(),
        product_name: order.product_name.clone(),
        request_id: order.request_id.clone(),
        supplier_order_id: order.supplier_order_id.clone(),
        millions: order.millions,
        validity_days: order.validity_days,
        quantity: order.quantity,
        wholesale_vnd: order.wholesale_vnd,
        wholesale_total_vnd: order.wholesale_vnd.saturating_mul(order.quantity),
        unit_retail_vnd: order.unit_retail_vnd,
        retail_total_vnd: order.retail_total_vnd,
        debited_usd: order.debited_usd,
        status: order.status.clone(),
        purchase_attempts: order.purchase_attempts,
        last_error_reason: order.last_error_reason.clone(),
        last_error_message: order.last_error_message.clone(),
        retry_after_at: order.retry_after_at.clone(),
        refunded_count: order.refunded_count,
        refunded_vnd: order.refunded_vnd,
        paid_at: order.paid_at.clone(),
        delivered_at: order.delivered_at.clone(),
        created_at: order.created_at.clone(),
        updated_at: order.updated_at.clone(),
    })
}
