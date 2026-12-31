use axum::extract::{Path, State};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::OptionalUser;
use crate::error::AppError;
use crate::models::{AdminQuoteDetails, ShopQuoteResponse};
use crate::services::order_service::{
    effective_retail_price, load_pricing_overrides, to_customer_product_dto,
};
use crate::validation::validate_quantity;
use crate::AppState;

/// Customer-safe product catalog — NEVER returns wholesale_vnd or balance fields.
pub async fn list_products(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let products = state
        .resell
        .list_products()
        .await
        .map_err(|e| e.into_app_error())?;
    let overrides = load_pricing_overrides(&state.db).await?;

    let items: Vec<_> = products
        .iter()
        .map(|p| to_customer_product_dto(p, &overrides))
        .collect();

    Ok(Json(json!({ "products": items })))
}

/// Customer-safe single product view — NEVER returns wholesale_vnd or balance fields.
pub async fn get_product(
    State(state): State<AppState>,
    Path(product_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let product = state
        .resell
        .get_product(&product_id)
        .await
        .map_err(|e| e.into_app_error())?;
    let overrides = load_pricing_overrides(&state.db).await?;

    let dto = to_customer_product_dto(&product, &overrides);
    Ok(Json(json!({ "product": dto })))
}

#[derive(Debug, Deserialize)]
pub struct QuoteInput {
    pub quantity: i64,
}

/// Fresh product quote — calls upstream `POST /products/{product_id}/quote` live.
/// Includes `admin_quote` (wholesale/debit_usd/shortfall_usd) ONLY if caller has role `admin`.
pub async fn quote_product(
    State(state): State<AppState>,
    OptionalUser(user): OptionalUser,
    Path(product_id): Path<String>,
    Json(input): Json<QuoteInput>,
) -> Result<Json<ShopQuoteResponse>, AppError> {
    let product = state
        .resell
        .get_product(&product_id)
        .await
        .map_err(|e| e.into_app_error())?;

    let is_admin = user.as_ref().map(|u| u.role == "admin").unwrap_or(false);
    let overrides = load_pricing_overrides(&state.db).await?;
    let unit_retail_vnd = effective_retail_price(&product, &overrides);

    if !product.enabled || !product.available {
        return Ok(Json(ShopQuoteResponse {
            can_buy: false,
            product_id: product.canonical_id(),
            millions: product.millions,
            validity_days: product.validity_days,
            quantity: input.quantity,
            unit_retail_vnd,
            total_retail_vnd: unit_retail_vnd.saturating_mul(input.quantity.max(0)),
            reason: Some("PRODUCT_UNAVAILABLE".to_string()),
            admin_quote: None,
        }));
    }

    let qty = validate_quantity(input.quantity, product.max_quantity)?;

    let upstream_quote = state
        .resell
        .quote_product(&product.canonical_id(), qty)
        .await
        .map_err(|e| e.into_app_error())?;

    let admin_quote = if is_admin {
        Some(AdminQuoteDetails {
            wholesale_vnd: upstream_quote.product.wholesale_vnd,
            total_wholesale_vnd: upstream_quote.total_vnd,
            debit_usd: upstream_quote.debit_usd,
            shortfall_usd: upstream_quote.shortfall_usd,
        })
    } else {
        None
    };

    Ok(Json(ShopQuoteResponse {
        can_buy: upstream_quote.can_buy,
        product_id: product.canonical_id(),
        millions: product.millions,
        validity_days: product.validity_days,
        quantity: qty,
        unit_retail_vnd,
        total_retail_vnd: unit_retail_vnd.saturating_mul(qty),
        reason: upstream_quote.reason,
        admin_quote,
    }))
}
