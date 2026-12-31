use std::collections::{BTreeMap, HashMap};

use axum::extract::State;
use axum::Json;
use chrono::{Duration, Utc};
use sqlx::Row;

use crate::auth::AuthUser;
use crate::config::GPT_BASE_URL;
use crate::error::AppError;
use crate::models::{
    CustomerDailySeriesPoint, CustomerDashboardResponse, CustomerDashboardStats,
    CustomerKeyItemDto, CustomerKeysResponse, PackageBreakdownItem,
};
use crate::services::order_service::{to_customer_order_dto, OrderRow};
use crate::AppState;

/// Masks the middle of an API key (e.g. `sk-mock-...993A` or `sk-inf-...1234`)
/// and extracts the exact last 4 characters.
fn mask_middle_key(raw: &str) -> (String, String) {
    let chars: Vec<char> = raw.chars().collect();
    if chars.len() <= 4 {
        let last4: String = chars.iter().collect();
        return ("****".to_string(), last4);
    }

    let last4: String = chars[chars.len() - 4..].iter().collect();

    // Preserve short prefix such as `sk-inf-` or `sk-mock-` when present
    if raw.starts_with("sk-") && chars.len() >= 12 {
        if let Some(second_dash) = raw[3..].find('-') {
            let prefix_end = 3 + second_dash + 1;
            if prefix_end <= 10 && prefix_end + 4 < raw.len() {
                let prefix = &raw[..prefix_end];
                return (format!("{prefix}...{last4}"), last4);
            }
        }
        return (format!("sk-...{last4}"), last4);
    }

    let prefix: String = chars.iter().take(3).collect();
    (format!("{prefix}...{last4}"), last4)
}

/// `GET /api/me/keys` — returns all delivered API keys belonging to the authenticated user,
/// strictly excluding 410-halted (`delivery_halted_gone`) or undelivered orders.
pub async fn list_my_keys(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<CustomerKeysResponse>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT
            ok.id AS key_row_id,
            o.order_code,
            o.product_id,
            o.product_name,
            o.millions,
            o.validity_days,
            ok.api_key,
            COALESCE(o.delivered_at, ok.created_at) AS delivered_at
        FROM order_keys ok
        INNER JOIN orders o ON o.id = ok.order_id
        WHERE o.buyer_user_id = ?
          AND o.status = 'delivered'
        ORDER BY COALESCE(o.delivered_at, ok.created_at) DESC, ok.key_index ASC
        "#,
    )
    .bind(&user.id)
    .fetch_all(&state.db)
    .await?;

    let mut items = Vec::with_capacity(rows.len());
    for r in rows {
        let key_row_id: i64 = r.get("key_row_id");
        let key_value: String = r.get("api_key");
        let (masked_key, last4) = mask_middle_key(&key_value);

        items.push(CustomerKeyItemDto {
            id: key_row_id.to_string(),
            order_code: r.get("order_code"),
            product_id: r.get("product_id"),
            product_name: r.get("product_name"),
            millions: r.get("millions"),
            validity_days: r.get("validity_days"),
            key_value,
            masked_key,
            last4,
            delivered_at: r.get("delivered_at"),
            status: "active".to_string(),
        });
    }

    let total = items.len();
    Ok(Json(CustomerKeysResponse {
        gpt_base_url: GPT_BASE_URL.to_string(),
        total,
        items,
    }))
}

/// `GET /api/me/dashboard` — aggregates stats, 7-day daily series, validity package breakdown,
/// and 5 most recent orders exclusively for the authenticated user.
pub async fn get_my_dashboard(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<CustomerDashboardResponse>, AppError> {
    let order_rows = sqlx::query(
        "SELECT * FROM orders WHERE buyer_user_id = ? ORDER BY created_at DESC",
    )
    .bind(&user.id)
    .fetch_all(&state.db)
    .await?;

    // Map delivered order_id -> actual delivered key count (strictly excluding 410-halted orders)
    let key_count_rows = sqlx::query(
        r#"
        SELECT ok.order_id, COUNT(*) AS cnt
        FROM order_keys ok
        INNER JOIN orders o ON o.id = ok.order_id
        WHERE o.buyer_user_id = ?
          AND o.status = 'delivered'
        GROUP BY ok.order_id
        "#,
    )
    .bind(&user.id)
    .fetch_all(&state.db)
    .await?;

    let mut delivered_keys_by_order: HashMap<String, i64> =
        HashMap::with_capacity(key_count_rows.len());
    for kr in key_count_rows {
        let oid: String = kr.get("order_id");
        let cnt: i64 = kr.get("cnt");
        delivered_keys_by_order.insert(oid, cnt);
    }

    let mut total_orders = 0_i64;
    let mut delivered_orders = 0_i64;
    let mut pending_orders = 0_i64;
    let mut total_keys = 0_i64;
    let mut total_millions_tokens = 0_i64;
    let mut total_spent_vnd = 0_i64;

    // Pre-seed last 7 UTC days
    let today = Utc::now().date_naive();
    let mut daily_map: BTreeMap<String, CustomerDailySeriesPoint> = BTreeMap::new();
    for offset in (0..7).rev() {
        let date = (today - Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string();
        daily_map.insert(
            date.clone(),
            CustomerDailySeriesPoint {
                date,
                orders_count: 0,
                keys_count: 0,
                millions_tokens: 0,
                spent_vnd: 0,
            },
        );
    }

    // Group delivered packages by validity_days
    let mut breakdown_map: BTreeMap<i64, PackageBreakdownItem> = BTreeMap::new();

    let mut orders = Vec::with_capacity(order_rows.len());
    for r in order_rows {
        let ord = OrderRow::from_row(&r);
        total_orders += 1;

        let is_delivered = ord.status == "delivered";
        let is_paid = ord.paid_at.is_some() || is_delivered;

        if is_delivered {
            delivered_orders += 1;
        } else {
            pending_orders += 1;
        }

        let order_keys_count = if is_delivered {
            delivered_keys_by_order.get(&ord.id).copied().unwrap_or(0)
        } else {
            0
        };
        let order_millions = ord.millions.saturating_mul(order_keys_count);

        if is_delivered {
            total_keys += order_keys_count;
            total_millions_tokens += order_millions;

            let entry = breakdown_map
                .entry(ord.validity_days)
                .or_insert_with(|| PackageBreakdownItem {
                    label: format!("{} ngày", ord.validity_days),
                    validity_days: ord.validity_days,
                    keys_count: 0,
                    millions_tokens: 0,
                    spent_vnd: 0,
                });
            entry.keys_count += order_keys_count;
            entry.millions_tokens += order_millions;
            entry.spent_vnd += ord.retail_total_vnd;
        }

        if is_paid {
            total_spent_vnd += ord.retail_total_vnd;
        }

        let day_key: String = ord.created_at.chars().take(10).collect();
        if let Some(pt) = daily_map.get_mut(&day_key) {
            pt.orders_count += 1;
            if is_delivered {
                pt.keys_count += order_keys_count;
                pt.millions_tokens += order_millions;
            }
            if is_paid {
                pt.spent_vnd += ord.retail_total_vnd;
            }
        }

        orders.push(ord);
    }

    let mut recent_orders = Vec::with_capacity(orders.len().min(5));
    for ord in orders.iter().take(5) {
        recent_orders.push(to_customer_order_dto(&state.db, ord, false).await?);
    }

    Ok(Json(CustomerDashboardResponse {
        stats: CustomerDashboardStats {
            total_orders,
            delivered_orders,
            pending_orders,
            total_keys,
            total_millions_tokens,
            total_spent_vnd,
        },
        daily_series: daily_map.into_values().collect(),
        package_breakdown: breakdown_map.into_values().collect(),
        recent_orders,
    }))
}
