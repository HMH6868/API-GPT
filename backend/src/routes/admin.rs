use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{Duration, Utc};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::AdminUser;
use crate::error::AppError;
use crate::models::{
    AdminOverviewResponse, AdminOverviewStats, DailySeriesPoint,
};
use crate::services::order_service::{
    get_admin_order_active_keys, load_admin_order_dto, load_pricing_overrides, reconcile_order,
    to_admin_product_dto, OrderRow,
};
use crate::services::refund_service::{
    list_admin_refunds, reconcile_admin_refund, submit_admin_refund, AdminCreateRefundInput,
};
use crate::validation::{
    validate_key_id, validate_key_or_refund_search, validate_key_status,
};
use crate::AppState;

pub async fn get_balance(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> Result<Json<Value>, AppError> {
    let balance = state
        .resell
        .get_balance()
        .await
        .map_err(|e| e.into_app_error())?;
    Ok(Json(serde_json::to_value(balance).unwrap()))
}

pub async fn get_overview(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> Result<Json<AdminOverviewResponse>, AppError> {
    let (balance, balance_error) = match state.resell.get_balance().await {
        Ok(b) => (Some(b), None),
        Err(e) => (None, Some(e.to_string())),
    };

    let rows = sqlx::query("SELECT * FROM orders ORDER BY created_at DESC")
        .fetch_all(&state.db)
        .await?;

    let mut total_orders = 0_i64;
    let mut delivered_orders = 0_i64;
    let mut attention_orders_count = 0_i64;
    let mut total_retail_revenue_vnd = 0_i64;
    let mut total_wholesale_cost_vnd = 0_i64;
    let mut total_refunded_vnd = 0_i64;
    let mut total_debited_usd = 0.0_f64;
    let mut attention_rows = Vec::new();

    // Pre-seed 7-day daily chart series
    let today = Utc::now().date_naive();
    let mut series_map: BTreeMap<String, DailySeriesPoint> = BTreeMap::new();
    for offset in (0..7).rev() {
        let d = (today - Duration::days(offset)).format("%Y-%m-%d").to_string();
        series_map.insert(
            d.clone(),
            DailySeriesPoint {
                date: d,
                orders_count: 0,
                revenue_vnd: 0,
                cost_vnd: 0,
                profit_vnd: 0,
            },
        );
    }

    for r in rows {
        let ord = OrderRow::from_row(&r);
        total_orders += 1;

        let is_attention = matches!(
            ord.status.as_str(),
            "pending_reconciliation"
                | "needs_admin_action"
                | "manual_reconciliation_required"
                | "delivery_halted_gone"
        );
        if is_attention {
            attention_orders_count += 1;
            if attention_rows.len() < 20 {
                attention_rows.push(ord.clone());
            }
        }

        if ord.status == "delivered" {
            delivered_orders += 1;
        }

        let is_paid = ord.paid_at.is_some();
        let wholesale_total = ord.wholesale_vnd.saturating_mul(ord.quantity);
        if is_paid {
            total_retail_revenue_vnd += ord.retail_total_vnd;
        }
        if ord.supplier_order_id.is_some() || ord.status == "delivered" {
            total_wholesale_cost_vnd += wholesale_total;
        }
        total_refunded_vnd += ord.refunded_vnd;
        if let Some(d_usd) = ord.debited_usd {
            total_debited_usd += d_usd;
        }

        let day_key: String = ord.created_at.chars().take(10).collect();
        if let Some(pt) = series_map.get_mut(&day_key) {
            pt.orders_count += 1;
            if is_paid {
                pt.revenue_vnd += ord.retail_total_vnd;
            }
            if ord.supplier_order_id.is_some() || ord.status == "delivered" {
                pt.cost_vnd += wholesale_total;
            }
            pt.profit_vnd = pt.revenue_vnd - pt.cost_vnd;
        }
    }

    let mut attention_orders = Vec::with_capacity(attention_rows.len());
    for ord in &attention_rows {
        attention_orders.push(load_admin_order_dto(&state.db, ord).await?);
    }

    let stats = AdminOverviewStats {
        total_orders,
        delivered_orders,
        attention_orders_count,
        total_retail_revenue_vnd,
        total_wholesale_cost_vnd,
        gross_profit_vnd: total_retail_revenue_vnd - total_wholesale_cost_vnd,
        total_refunded_vnd,
        total_debited_usd: (total_debited_usd * 100_000_000.0).round() / 100_000_000.0,
    };

    Ok(Json(AdminOverviewResponse {
        balance,
        balance_error,
        stats,
        daily_series: series_map.into_values().collect(),
        attention_orders,
    }))
}

pub async fn list_admin_products(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
) -> Result<Json<Value>, AppError> {
    let products = state
        .resell
        .list_products()
        .await
        .map_err(|e| e.into_app_error())?;
    let overrides = load_pricing_overrides(&state.db).await?;
    let items: Vec<_> = products
        .iter()
        .map(|p| to_admin_product_dto(p, &overrides))
        .collect();
    Ok(Json(json!({ "products": items })))
}

#[derive(Debug, Deserialize)]
pub struct UpdateProductPriceInput {
    pub retail_vnd: Option<i64>,
}

pub async fn update_product_price(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path(product_id): Path<String>,
    Json(input): Json<UpdateProductPriceInput>,
) -> Result<Json<Value>, AppError> {
    let product = state
        .resell
        .get_product(&product_id)
        .await
        .map_err(|e| e.into_app_error())?;
    let cid = product.canonical_id();

    match input.retail_vnd {
        Some(price) => {
            if price <= 0 {
                return Err(AppError::bad_request(
                    "INVALID_PRICE",
                    "Giá bán lẻ phải lớn hơn 0 VND",
                ));
            }
            let now = Utc::now().to_rfc3339();
            sqlx::query(
                r#"
                INSERT INTO product_pricing (product_id, custom_retail_vnd, updated_by, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(product_id)
                DO UPDATE SET custom_retail_vnd = excluded.custom_retail_vnd,
                              updated_by = excluded.updated_by,
                              updated_at = excluded.updated_at
                "#,
            )
            .bind(&cid)
            .bind(price)
            .bind(&admin.id)
            .bind(&now)
            .execute(&state.db)
            .await?;
        }
        None => {
            sqlx::query("DELETE FROM product_pricing WHERE product_id = ?")
                .bind(&cid)
                .execute(&state.db)
                .await?;
        }
    }

    let overrides = load_pricing_overrides(&state.db).await?;
    let dto = to_admin_product_dto(&product, &overrides);
    Ok(Json(json!({ "product": dto })))
}

#[derive(Debug, Deserialize)]
pub struct AdminOrdersQuery {
    #[serde(default = "default_page")]
    pub page: i64,
    #[serde(default)]
    pub status: String,
}

fn default_page() -> i64 {
    1
}

pub async fn list_admin_orders(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(q): Query<AdminOrdersQuery>,
) -> Result<Json<Value>, AppError> {
    let page = q.page.max(1);
    let page_size = 20_i64;
    let offset = (page - 1) * page_size;
    let status = q.status.trim().to_ascii_lowercase();

    let (rows, total): (Vec<sqlx::sqlite::SqliteRow>, i64) =
        if status.is_empty() || status == "all" {
            let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM orders")
                .fetch_one(&state.db)
                .await?;
            let rows = sqlx::query(
                "SELECT * FROM orders ORDER BY created_at DESC LIMIT ? OFFSET ?",
            )
            .bind(page_size)
            .bind(offset)
            .fetch_all(&state.db)
            .await?;
            (rows, total)
        } else if status == "attention" {
            let total: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM orders WHERE status IN ('pending_reconciliation', 'needs_admin_action', 'manual_reconciliation_required', 'delivery_halted_gone')",
            )
            .fetch_one(&state.db)
            .await?;
            let rows = sqlx::query(
                "SELECT * FROM orders WHERE status IN ('pending_reconciliation', 'needs_admin_action', 'manual_reconciliation_required', 'delivery_halted_gone') ORDER BY created_at DESC LIMIT ? OFFSET ?",
            )
            .bind(page_size)
            .bind(offset)
            .fetch_all(&state.db)
            .await?;
            (rows, total)
        } else {
            let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM orders WHERE status = ?")
                .bind(&status)
                .fetch_one(&state.db)
                .await?;
            let rows = sqlx::query(
                "SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?",
            )
            .bind(&status)
            .bind(page_size)
            .bind(offset)
            .fetch_all(&state.db)
            .await?;
            (rows, total)
        };

    let mut items = Vec::with_capacity(rows.len());
    for r in rows {
        let ord = OrderRow::from_row(&r);
        items.push(load_admin_order_dto(&state.db, &ord).await?);
    }

    Ok(Json(json!({
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size
    })))
}

pub async fn reconcile_admin_order(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path(order_code): Path<String>,
) -> Result<Json<Value>, AppError> {
    let row = reconcile_order(&state, &order_code).await?;
    let dto = load_admin_order_dto(&state.db, &row).await?;
    Ok(Json(json!({ "order": dto })))
}

pub async fn get_order_active_keys(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path(order_code): Path<String>,
) -> Result<Json<Value>, AppError> {
    let resp = get_admin_order_active_keys(&state, &order_code).await?;
    Ok(Json(serde_json::to_value(resp).unwrap()))
}

#[derive(Debug, Deserialize)]
pub struct PageOnlyQuery {
    #[serde(default = "default_page")]
    pub page: i64,
}

pub async fn list_supplier_orders(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(q): Query<PageOnlyQuery>,
) -> Result<Json<Value>, AppError> {
    let data = state
        .resell
        .list_orders(q.page)
        .await
        .map_err(|e| e.into_app_error())?;
    Ok(Json(serde_json::to_value(data).unwrap()))
}

pub async fn get_supplier_order(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let data = state
        .resell
        .get_order_by_id(&id)
        .await
        .map_err(|e| e.into_app_error())?;
    Ok(Json(serde_json::to_value(data).unwrap()))
}

pub async fn list_wallet_transactions(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(q): Query<PageOnlyQuery>,
) -> Result<Json<Value>, AppError> {
    let data = state
        .resell
        .list_wallet_transactions(q.page)
        .await
        .map_err(|e| e.into_app_error())?;
    Ok(Json(serde_json::to_value(data).unwrap()))
}

#[derive(Debug, Deserialize)]
pub struct KeyOrRefundListQuery {
    #[serde(default = "default_page")]
    pub page: i64,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub search: String,
}

pub async fn list_keys(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(q): Query<KeyOrRefundListQuery>,
) -> Result<Json<Value>, AppError> {
    let valid_status = validate_key_status(&q.status)?;
    let valid_search = validate_key_or_refund_search(&q.search)?;

    let data = state
        .resell
        .list_keys(q.page, &valid_status, &valid_search)
        .await
        .map_err(|e| e.into_app_error())?;
    Ok(Json(serde_json::to_value(data).unwrap()))
}

pub async fn get_key_quote(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path(key_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let valid_id = validate_key_id(&key_id)?;
    let quote = state
        .resell
        .get_key_quote(&valid_id)
        .await
        .map_err(|e| e.into_app_error())?;
    Ok(Json(serde_json::to_value(quote).unwrap()))
}

pub async fn create_refund(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Json(input): Json<AdminCreateRefundInput>,
) -> Result<Json<Value>, AppError> {
    let record = submit_admin_refund(&state, &admin.id, input).await?;
    Ok(Json(json!({ "refund": record })))
}

pub async fn list_refunds(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(q): Query<KeyOrRefundListQuery>,
) -> Result<Json<Value>, AppError> {
    let resp = list_admin_refunds(&state, q.page, &q.status, &q.search).await?;
    Ok(Json(serde_json::to_value(resp).unwrap()))
}

pub async fn reconcile_refund(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path(request_id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let record = reconcile_admin_refund(&state, &request_id).await?;
    Ok(Json(json!({ "refund": record })))
}
