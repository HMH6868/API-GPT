use axum::extract::{Path, State};
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;

use crate::auth::AuthUser;
use crate::error::AppError;
use crate::models::{CartItemDto, CartResponse};
use crate::services::order_service::{effective_retail_price, load_pricing_overrides};
use crate::validation::validate_quantity;
use crate::AppState;

async fn build_cart_response(state: &AppState, user_id: &str) -> Result<CartResponse, AppError> {
    let rows = sqlx::query(
        "SELECT product_id, quantity FROM cart_items WHERE user_id = ? ORDER BY updated_at ASC",
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;

    if rows.is_empty() {
        return Ok(CartResponse {
            items: Vec::new(),
            total_items: 0,
            total_retail_vnd: 0,
        });
    }

    let products = state
        .resell
        .list_products()
        .await
        .map_err(|e| e.into_app_error())?;
    let overrides = load_pricing_overrides(&state.db).await?;

    let mut items = Vec::new();
    let mut total_items = 0_i64;
    let mut total_retail_vnd = 0_i64;

    for row in rows {
        let product_id: String = row.get("product_id");
        let quantity: i64 = row.get("quantity");

        if let Some(p) = products
            .iter()
            .find(|p| p.canonical_id() == product_id || p.id == product_id)
        {
            let unit_retail_vnd = effective_retail_price(p, &overrides);
            let line_total_vnd = unit_retail_vnd.saturating_mul(quantity);
            total_items += quantity;
            total_retail_vnd += line_total_vnd;
            items.push(CartItemDto {
                product_id: p.canonical_id(),
                name: p.name.clone(),
                millions: p.millions,
                validity_days: p.validity_days,
                quantity,
                max_quantity: p.effective_max_quantity(),
                available: p.available,
                enabled: p.enabled,
                unit_retail_vnd,
                line_total_vnd,
            });
        }
    }

    Ok(CartResponse {
        items,
        total_items,
        total_retail_vnd,
    })
}

pub async fn get_cart(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<CartResponse>, AppError> {
    Ok(Json(build_cart_response(&state, &user.id).await?))
}

#[derive(Debug, Deserialize)]
pub struct AddCartItemInput {
    pub product_id: String,
    pub quantity: i64,
}

pub async fn add_cart_item(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<AddCartItemInput>,
) -> Result<Json<CartResponse>, AppError> {
    let product = state
        .resell
        .get_product(&input.product_id)
        .await
        .map_err(|e| e.into_app_error())?;

    if !product.enabled || !product.available {
        return Err(AppError::conflict(
            "PRODUCT_UNAVAILABLE",
            "Gói khóa hiện không khả dụng để thêm vào giỏ",
            None,
        ));
    }

    let pid = product.canonical_id();
    let existing_qty: Option<i64> = sqlx::query_scalar(
        "SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ?",
    )
    .bind(&user.id)
    .bind(&pid)
    .fetch_optional(&state.db)
    .await?;

    let new_qty = validate_quantity(
        existing_qty.unwrap_or(0) + input.quantity,
        product.max_quantity,
    )?;

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        r#"
        INSERT INTO cart_items (user_id, product_id, quantity, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, product_id)
        DO UPDATE SET quantity = excluded.quantity, updated_at = excluded.updated_at
        "#,
    )
    .bind(&user.id)
    .bind(&pid)
    .bind(new_qty)
    .bind(&now)
    .execute(&state.db)
    .await?;

    Ok(Json(build_cart_response(&state, &user.id).await?))
}

#[derive(Debug, Deserialize)]
pub struct UpdateCartItemInput {
    pub quantity: i64,
}

pub async fn update_cart_item(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(product_id): Path<String>,
    Json(input): Json<UpdateCartItemInput>,
) -> Result<Json<CartResponse>, AppError> {
    let product = state
        .resell
        .get_product(&product_id)
        .await
        .map_err(|e| e.into_app_error())?;
    let qty = validate_quantity(input.quantity, product.max_quantity)?;
    let pid = product.canonical_id();
    let now = Utc::now().to_rfc3339();

    let res = sqlx::query(
        "UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND product_id = ?",
    )
    .bind(qty)
    .bind(&now)
    .bind(&user.id)
    .bind(&pid)
    .execute(&state.db)
    .await?;

    if res.rows_affected() == 0 {
        sqlx::query(
            "INSERT INTO cart_items (user_id, product_id, quantity, updated_at) VALUES (?, ?, ?, ?)",
        )
        .bind(&user.id)
        .bind(&pid)
        .bind(qty)
        .bind(&now)
        .execute(&state.db)
        .await?;
    }

    Ok(Json(build_cart_response(&state, &user.id).await?))
}

pub async fn remove_cart_item(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(product_id): Path<String>,
) -> Result<Json<CartResponse>, AppError> {
    sqlx::query("DELETE FROM cart_items WHERE user_id = ? AND product_id = ?")
        .bind(&user.id)
        .bind(&product_id)
        .execute(&state.db)
        .await?;

    Ok(Json(build_cart_response(&state, &user.id).await?))
}

pub async fn clear_cart(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<Value>, AppError> {
    sqlx::query("DELETE FROM cart_items WHERE user_id = ?")
        .bind(&user.id)
        .execute(&state.db)
        .await?;

    Ok(Json(json!({ "ok": true })))
}
