use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

/// Deserializes a JSON string, integer, or unsigned integer strictly into a `String`,
/// preventing JavaScript/JSON 64-bit integer truncation (e.g. `"9007199254740993"`).
pub fn deserialize_string_id<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Value::deserialize(deserializer)?;
    match val {
        Value::String(s) => Ok(s),
        Value::Number(n) => Ok(n.to_string()),
        other => Err(serde::de::Error::custom(format!(
            "expected string or integer ID, got {other}"
        ))),
    }
}

pub fn deserialize_opt_string_id<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let val = Option::<Value>::deserialize(deserializer)?;
    match val {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(Value::Number(n)) => Ok(Some(n.to_string())),
        Some(other) => Err(serde::de::Error::custom(format!(
            "expected string, integer, or null ID, got {other}"
        ))),
    }
}

pub fn deserialize_string_id_or_empty<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(deserialize_opt_string_id(deserializer)?.unwrap_or_default())
}

// ============================================================================
// Upstream InfinityAPI Resell API DTOs
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellEnvelope<T> {
    pub code: i64,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub data: Option<T>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellBalance {
    pub balance_usd: f64,
    pub balance_vnd: i64,
    pub rate_vnd: i64,
    pub topup_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellProduct {
    #[serde(default, deserialize_with = "deserialize_string_id_or_empty")]
    pub id: String,
    #[serde(default, deserialize_with = "deserialize_opt_string_id")]
    pub product_id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub millions: i64,
    pub validity_days: i64,
    pub stock: i64,
    pub enabled: bool,
    pub available: bool,
    pub max_quantity: i64,
    pub wholesale_vnd: i64,
    pub retail_vnd: i64,
}

impl ResellProduct {
    pub fn canonical_id(&self) -> String {
        self.product_id
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| self.id.clone())
    }

    pub fn effective_max_quantity(&self) -> i64 {
        self.max_quantity.clamp(0, 100)
    }

    pub fn is_purchasable(&self) -> bool {
        self.enabled && self.available && self.stock > 0 && self.effective_max_quantity() >= 1
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellProductsData {
    pub products: Vec<ResellProduct>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellProductSingleData {
    pub product: ResellProduct,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellQuoteRequest {
    pub quantity: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellQuoteProduct {
    #[serde(
        default,
        alias = "product_id",
        deserialize_with = "deserialize_opt_string_id"
    )]
    pub id: Option<String>,
    #[serde(default)]
    pub millions: Option<i64>,
    #[serde(default)]
    pub validity_days: Option<i64>,
    pub wholesale_vnd: i64,
    #[serde(default)]
    pub retail_vnd: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellQuoteResponse {
    pub can_buy: bool,
    pub product: ResellQuoteProduct,
    pub total_vnd: i64,
    pub debit_usd: f64,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub shortfall_usd: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ResellCreateOrderRequest {
    pub request_id: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub wholesale_vnd: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellOrderResponse {
    #[serde(deserialize_with = "deserialize_string_id")]
    pub id: String,
    pub request_id: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub wholesale_vnd: i64,
    pub debited_usd: f64,
    #[serde(default)]
    pub keys: Vec<String>,
    #[serde(default)]
    pub payment_status: Option<String>,
    #[serde(default)]
    pub refunded_count: i64,
    #[serde(default)]
    pub refunded_vnd: i64,
    #[serde(default)]
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellOrderPaymentStatus {
    #[serde(deserialize_with = "deserialize_string_id")]
    pub id: String,
    pub request_id: String,
    pub payment_status: String,
    #[serde(default)]
    pub debited_usd: Option<f64>,
    #[serde(default)]
    pub refunded_count: i64,
    #[serde(default)]
    pub refunded_vnd: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellSupplierOrderItem {
    #[serde(deserialize_with = "deserialize_string_id")]
    pub id: String,
    pub request_id: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub wholesale_vnd: i64,
    pub debited_usd: f64,
    pub payment_status: String,
    #[serde(default)]
    pub refunded_count: i64,
    #[serde(default)]
    pub refunded_vnd: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellPaginated<T> {
    pub items: Vec<T>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellWalletTransaction {
    #[serde(deserialize_with = "deserialize_string_id")]
    pub id: String,
    #[serde(rename = "type")]
    pub tx_type: String,
    #[serde(default, deserialize_with = "deserialize_opt_string_id")]
    pub order_id: Option<String>,
    pub amount_usd: f64,
    pub amount_vnd: i64,
    pub balance_after_usd: f64,
    pub description: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellKeysSummary {
    pub total_keys: i64,
    pub refundable_count: i64,
    pub refundable_vnd: i64,
    pub refunded_count: i64,
    pub refunded_vnd: i64,
    pub pending_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellKeyItem {
    #[serde(deserialize_with = "deserialize_string_id")]
    pub key_id: String,
    #[serde(deserialize_with = "deserialize_string_id")]
    pub order_id: String,
    pub masked_key: String,
    pub status: String,
    pub tokens_used: i64,
    pub token_limit: i64,
    pub eligible: bool,
    #[serde(default)]
    pub block_reason: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string_id")]
    pub pending_id: Option<String>,
    pub refund_vnd: i64,
    pub refund_usd: f64,
    pub mode: String,
    #[serde(default)]
    pub modified: bool,
    #[serde(default)]
    pub redeem_topup_tokens: i64,
    #[serde(default)]
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellKeysListData {
    pub items: Vec<ResellKeyItem>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
    pub summary: ResellKeysSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellCreateRefundRequest {
    pub request_id: String,
    #[serde(deserialize_with = "deserialize_string_id")]
    pub key_id: String,
    pub expected_tokens_used: i64,
    pub expected_refund_vnd: i64,
    pub expected_mode: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResellRefundItem {
    #[serde(alias = "id", deserialize_with = "deserialize_string_id")]
    pub refund_id: String,
    pub request_id: String,
    #[serde(deserialize_with = "deserialize_string_id")]
    pub key_id: String,
    #[serde(deserialize_with = "deserialize_string_id")]
    pub order_id: String,
    pub masked_key: String,
    pub status: String,
    pub mode: String,
    pub amount_vnd: i64,
    pub amount_usd: f64,
    pub reason: String,
    #[serde(default)]
    pub reject_reason: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub updated_at: Option<String>,
}

// ============================================================================
// Shop REST API DTOs (Customer-safe & Admin)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserPublic {
    pub id: String,
    pub email: String,
    pub full_name: String,
    pub role: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthResponse {
    pub status: String,
    pub mock_mode: bool,
    pub token_configured: bool,
    pub allow_payment_simulation: bool,
    pub gpt_base_url: String,
}

/// Customer-safe product representation — NEVER includes wholesale_vnd or balance!
#[derive(Debug, Clone, Serialize)]
pub struct CustomerProductDto {
    pub id: String,
    pub product_id: String,
    pub name: String,
    pub description: String,
    pub millions: i64,
    pub validity_days: i64,
    pub stock: i64,
    pub enabled: bool,
    pub available: bool,
    pub max_quantity: i64,
    pub retail_vnd: i64,
}

/// Admin product representation with wholesale, custom price, and margin metrics.
#[derive(Debug, Clone, Serialize)]
pub struct AdminProductDto {
    pub id: String,
    pub product_id: String,
    pub name: String,
    pub description: String,
    pub millions: i64,
    pub validity_days: i64,
    pub stock: i64,
    pub enabled: bool,
    pub available: bool,
    pub max_quantity: i64,
    pub wholesale_vnd: i64,
    pub supplier_retail_vnd: i64,
    pub custom_retail_vnd: Option<i64>,
    pub retail_vnd: i64,
    pub margin_vnd: i64,
    pub margin_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminQuoteDetails {
    pub wholesale_vnd: i64,
    pub total_wholesale_vnd: i64,
    pub debit_usd: f64,
    pub shortfall_usd: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShopQuoteResponse {
    pub can_buy: bool,
    pub product_id: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub unit_retail_vnd: i64,
    pub total_retail_vnd: i64,
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub admin_quote: Option<AdminQuoteDetails>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CartItemDto {
    pub product_id: String,
    pub name: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub max_quantity: i64,
    pub available: bool,
    pub enabled: bool,
    pub unit_retail_vnd: i64,
    pub line_total_vnd: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CartResponse {
    pub items: Vec<CartItemDto>,
    pub total_items: i64,
    pub total_retail_vnd: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct OrderKeyDto {
    pub key_index: i64,
    pub api_key: String,
    pub masked_key: String,
}

/// Customer-safe order summary / detail. NEVER exposes wholesale_vnd or debited_usd!
#[derive(Debug, Clone, Serialize)]
pub struct CustomerOrderDto {
    pub order_code: String,
    pub product_id: String,
    pub product_name: String,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub unit_retail_vnd: i64,
    pub retail_total_vnd: i64,
    pub status: String,
    pub delivery_halted: bool,
    pub gpt_base_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keys: Option<Vec<OrderKeyDto>>,
    pub paid_at: Option<String>,
    pub delivered_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Admin order view with full reconciliation, supplier, cost, and refund details.
#[derive(Debug, Clone, Serialize)]
pub struct AdminOrderDto {
    pub id: String,
    pub order_code: String,
    pub buyer_user_id: String,
    pub buyer_email: String,
    pub buyer_name: String,
    pub product_id: String,
    pub product_name: String,
    pub request_id: String,
    pub supplier_order_id: Option<String>,
    pub millions: i64,
    pub validity_days: i64,
    pub quantity: i64,
    pub wholesale_vnd: i64,
    pub wholesale_total_vnd: i64,
    pub unit_retail_vnd: i64,
    pub retail_total_vnd: i64,
    pub debited_usd: Option<f64>,
    pub status: String,
    pub purchase_attempts: i64,
    pub last_error_reason: Option<String>,
    pub last_error_message: Option<String>,
    pub retry_after_at: Option<String>,
    pub refunded_count: i64,
    pub refunded_vnd: i64,
    pub paid_at: Option<String>,
    pub delivered_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminOverviewStats {
    pub total_orders: i64,
    pub delivered_orders: i64,
    pub attention_orders_count: i64,
    pub total_retail_revenue_vnd: i64,
    pub total_wholesale_cost_vnd: i64,
    pub gross_profit_vnd: i64,
    pub total_refunded_vnd: i64,
    pub total_debited_usd: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DailySeriesPoint {
    pub date: String,
    pub orders_count: i64,
    pub revenue_vnd: i64,
    pub cost_vnd: i64,
    pub profit_vnd: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminOverviewResponse {
    pub balance: Option<ResellBalance>,
    pub balance_error: Option<String>,
    pub stats: AdminOverviewStats,
    pub daily_series: Vec<DailySeriesPoint>,
    pub attention_orders: Vec<AdminOrderDto>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminRefundRecordDto {
    pub refund_id: Option<String>,
    pub request_id: String,
    pub key_id: String,
    pub order_id: Option<String>,
    pub masked_key: Option<String>,
    pub status: String,
    pub mode: String,
    pub amount_vnd: i64,
    pub amount_usd: f64,
    pub reason: String,
    pub reject_reason: Option<String>,
    pub last_error_reason: Option<String>,
    pub wallet_reconciled: bool,
    pub wallet_tx_id: Option<String>,
    pub order_refunded_count: Option<i64>,
    pub order_refunded_vnd: Option<i64>,
    pub created_at: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminRefundsListResponse {
    pub items: Vec<AdminRefundRecordDto>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
}

// ============================================================================
// Customer Console DTOs (/api/me/keys, /api/me/dashboard)
// ============================================================================

#[derive(Debug, Clone, Serialize)]
pub struct CustomerKeyItemDto {
    pub id: String,
    pub order_code: String,
    pub product_id: String,
    pub product_name: String,
    pub millions: i64,
    pub validity_days: i64,
    pub key_value: String,
    pub masked_key: String,
    pub last4: String,
    pub delivered_at: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomerKeysResponse {
    pub gpt_base_url: String,
    pub total: usize,
    pub items: Vec<CustomerKeyItemDto>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomerDashboardStats {
    pub total_orders: i64,
    pub delivered_orders: i64,
    pub pending_orders: i64,
    pub total_keys: i64,
    pub total_millions_tokens: i64,
    pub total_spent_vnd: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomerDailySeriesPoint {
    pub date: String,
    pub orders_count: i64,
    pub keys_count: i64,
    pub millions_tokens: i64,
    pub spent_vnd: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct PackageBreakdownItem {
    pub label: String,
    pub validity_days: i64,
    pub keys_count: i64,
    pub millions_tokens: i64,
    pub spent_vnd: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomerDashboardResponse {
    pub stats: CustomerDashboardStats,
    pub daily_series: Vec<CustomerDailySeriesPoint>,
    pub package_breakdown: Vec<PackageBreakdownItem>,
    pub recent_orders: Vec<CustomerOrderDto>,
}
