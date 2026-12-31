use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde_json::{json, Value};

use crate::auth::{sign_hmac_hex, verify_hmac_hex, AuthUser};
use crate::error::AppError;
use crate::services::order_service::{
    create_checkout_orders, get_order_row_by_code, process_verified_payment_webhook,
    to_customer_order_dto, CheckoutRequest, OrderRow, PaymentWebhookPayload,
};
use crate::validation::new_uuid_v4;
use crate::AppState;

pub async fn checkout(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<CheckoutRequest>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let orders = create_checkout_orders(&state, &user.id, req).await?;
    Ok((StatusCode::CREATED, Json(json!({ "orders": orders }))))
}

/// Lists ONLY the currently authenticated user's orders.
pub async fn list_my_orders(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<Value>, AppError> {
    let rows = sqlx::query("SELECT * FROM orders WHERE buyer_user_id = ? ORDER BY created_at DESC")
        .bind(&user.id)
        .fetch_all(&state.db)
        .await?;

    let mut orders = Vec::with_capacity(rows.len());
    for r in rows {
        let row = OrderRow::from_row(&r);
        orders.push(to_customer_order_dto(&state.db, &row, false).await?);
    }

    Ok(Json(json!({ "orders": orders })))
}

/// Returns order detail (with keys when delivered and NOT 410-halted).
/// Returns HTTP 403 if caller is neither the owner nor an admin.
pub async fn get_order_detail(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(order_code): Path<String>,
) -> Result<Json<Value>, AppError> {
    let row = get_order_row_by_code(&state.db, &order_code).await?;

    if row.buyer_user_id != user.id && user.role != "admin" {
        return Err(AppError::forbidden(
            "ORDER_FORBIDDEN",
            "Bạn không có quyền xem đơn hàng của tài khoản khác",
        ));
    }

    let dto = to_customer_order_dto(&state.db, &row, true).await?;
    Ok(Json(json!({ "order": dto })))
}

/// Sandbox-only payment simulation (`ALLOW_PAYMENT_SIMULATION=true`):
/// Builds and signs a real HMAC-SHA256 webhook payload and executes the verified webhook flow.
pub async fn simulate_payment(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(order_code): Path<String>,
) -> Result<Json<Value>, AppError> {
    if !state.config.allow_payment_simulation {
        return Err(AppError::forbidden(
            "SIMULATION_DISABLED",
            "Tính năng giả lập thanh toán đã tắt trên môi trường này",
        ));
    }

    let row = get_order_row_by_code(&state.db, &order_code).await?;
    if row.buyer_user_id != user.id && user.role != "admin" {
        return Err(AppError::forbidden(
            "ORDER_FORBIDDEN",
            "Bạn không có quyền thanh toán hộ đơn hàng của tài khoản khác",
        ));
    }

    let payload = PaymentWebhookPayload {
        order_code: row.order_code.clone(),
        paid_amount_vnd: row.retail_total_vnd,
        buyer_user_id: row.buyer_user_id.clone(),
        provider_tx_id: format!("sim-{}", new_uuid_v4()),
    };

    let raw_bytes = serde_json::to_vec(&payload)
        .map_err(|_| AppError::internal("Không thể tuần tự hóa payload webhook giả lập"))?;
    let sig = sign_hmac_hex(state.config.payment_webhook_secret.expose(), &raw_bytes);

    if !verify_hmac_hex(
        state.config.payment_webhook_secret.expose(),
        &raw_bytes,
        &sig,
    ) {
        return Err(AppError::internal("Xác thực chữ ký nội bộ thất bại"));
    }

    let webhook_result = process_verified_payment_webhook(&state, payload).await?;
    let updated_row = get_order_row_by_code(&state.db, &order_code).await?;
    let order_dto = to_customer_order_dto(&state.db, &updated_row, true).await?;

    Ok(Json(json!({
        "webhook": webhook_result,
        "order": order_dto
    })))
}

/// Verified payment webhook endpoint.
/// Requires valid `X-Webhook-Signature` HMAC-SHA256 hex digest of raw request body
/// signed with `PAYMENT_WEBHOOK_SECRET`.
pub async fn payment_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, AppError> {
    let provided_sig = headers
        .get("X-Webhook-Signature")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    if provided_sig.is_empty()
        || !verify_hmac_hex(
            state.config.payment_webhook_secret.expose(),
            &body,
            provided_sig,
        )
    {
        return Err(AppError::unauthorized(
            "Chữ ký HMAC X-Webhook-Signature không hợp lệ",
        ));
    }

    let payload: PaymentWebhookPayload = serde_json::from_slice(&body).map_err(|_| {
        AppError::bad_request(
            "INVALID_WEBHOOK_PAYLOAD",
            "Dữ liệu JSON webhook thanh toán không hợp lệ",
        )
    })?;

    let result = process_verified_payment_webhook(&state, payload).await?;
    Ok(Json(json!({ "result": result })))
}
