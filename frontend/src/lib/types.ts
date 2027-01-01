export interface UserPublic {
  id: string;
  email: string;
  full_name: string;
  role: "admin" | "customer" | string;
  created_at: string;
}

export interface HealthResponse {
  status: string;
  mock_mode: boolean;
  token_configured: boolean;
  allow_payment_simulation?: boolean;
  gpt_base_url: string;
}

export interface CustomerProduct {
  id: string;
  product_id: string;
  name: string;
  description: string;
  millions: number;
  validity_days: number;
  stock: number;
  enabled: boolean;
  available: boolean;
  max_quantity: number;
  retail_vnd: number;
}

export interface AdminProduct extends CustomerProduct {
  wholesale_vnd: number;
  supplier_retail_vnd: number;
  custom_retail_vnd: number | null;
  margin_vnd: number;
  margin_percent: number;
}

export interface AdminQuoteDetails {
  wholesale_vnd: number;
  total_wholesale_vnd: number;
  debit_usd: number;
  shortfall_usd: number | null;
}

export interface ShopQuoteResponse {
  can_buy: boolean;
  product_id: string;
  millions: number;
  validity_days: number;
  quantity: number;
  unit_retail_vnd: number;
  total_retail_vnd: number;
  reason: string | null;
  admin_quote?: AdminQuoteDetails | null;
}

export interface CartItem {
  product_id: string;
  name: string;
  millions: number;
  validity_days: number;
  quantity: number;
  max_quantity: number;
  available: boolean;
  enabled: boolean;
  unit_retail_vnd: number;
  line_total_vnd: number;
}

export interface CartResponse {
  items: CartItem[];
  total_items: number;
  total_retail_vnd: number;
}

export interface OrderKey {
  key_index: number;
  api_key: string;
  masked_key: string;
}

export interface CustomerOrder {
  order_code: string;
  product_id: string;
  product_name: string;
  millions: number;
  validity_days: number;
  quantity: number;
  unit_retail_vnd: number;
  retail_total_vnd: number;
  status: string;
  delivery_halted: boolean;
  gpt_base_url: string;
  keys?: OrderKey[] | null;
  paid_at: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResellBalance {
  balance_usd: number;
  balance_vnd: number;
  rate_vnd: number;
  topup_url: string;
}

export interface AdminOrder {
  id: string;
  order_code: string;
  buyer_user_id: string;
  buyer_email: string;
  buyer_name: string;
  product_id: string;
  product_name: string;
  request_id: string;
  supplier_order_id: string | null;
  millions: number;
  validity_days: number;
  quantity: number;
  wholesale_vnd: number;
  wholesale_total_vnd: number;
  unit_retail_vnd: number;
  retail_total_vnd: number;
  debited_usd: number | null;
  status: string;
  purchase_attempts: number;
  last_error_reason: string | null;
  last_error_message: string | null;
  retry_after_at: string | null;
  refunded_count: number;
  refunded_vnd: number;
  paid_at: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminOverviewStats {
  total_orders: number;
  delivered_orders: number;
  attention_orders_count: number;
  total_retail_revenue_vnd: number;
  total_wholesale_cost_vnd: number;
  gross_profit_vnd: number;
  total_refunded_vnd: number;
  total_debited_usd: number;
}

export interface DailySeriesPoint {
  date: string;
  orders_count: number;
  revenue_vnd: number;
  cost_vnd: number;
  profit_vnd: number;
}

export interface AdminOverviewResponse {
  balance: ResellBalance | null;
  balance_error: string | null;
  stats: AdminOverviewStats;
  daily_series: DailySeriesPoint[];
  attention_orders: AdminOrder[];
}

export interface ResellSupplierOrderItem {
  id: string;
  request_id: string;
  millions: number;
  validity_days: number;
  quantity: number;
  wholesale_vnd: number;
  debited_usd: number;
  payment_status: string;
  refunded_count: number;
  refunded_vnd: number;
  created_at: string;
}

export interface ResellSupplierOrderDetail {
  id: string;
  request_id: string;
  millions: number;
  validity_days: number;
  quantity: number;
  wholesale_vnd: number;
  debited_usd: number;
  keys?: string[];
  payment_status?: string | null;
  refunded_count: number;
  refunded_vnd: number;
  created_at?: string | null;
}

export interface ResellWalletTransaction {
  id: string;
  type: string;
  order_id: string | null;
  amount_usd: number;
  amount_vnd: number;
  balance_after_usd: number;
  description: string;
  created_at: string;
}

export interface ResellKeysSummary {
  total_keys: number;
  refundable_count: number;
  refundable_vnd: number;
  refunded_count: number;
  refunded_vnd: number;
  pending_count: number;
}

/**
 * `key_id` and `order_id` are strictly string to prevent 64-bit integer truncation
 * in JavaScript (e.g., "9007199254740993").
 */
export interface ResellKeyItem {
  key_id: string;
  order_id: string;
  masked_key: string;
  status: string;
  tokens_used: number;
  token_limit: number;
  eligible: boolean;
  block_reason: string | null;
  pending_id: string | null;
  refund_vnd: number;
  refund_usd: number;
  mode: "auto" | "review" | "disabled" | string;
  modified: boolean;
  redeem_topup_tokens: number;
  created_at?: string | null;
}

export interface ResellKeysListResponse {
  items: ResellKeyItem[];
  total: number;
  page: number;
  page_size: number;
  summary: ResellKeysSummary;
}

export interface AdminRefundRecord {
  refund_id: string | null;
  request_id: string;
  key_id: string;
  order_id: string | null;
  masked_key: string | null;
  status: string;
  mode: string;
  amount_vnd: number;
  amount_usd: number;
  reason: string;
  reject_reason: string | null;
  last_error_reason: string | null;
  wallet_reconciled: boolean;
  wallet_tx_id: string | null;
  order_refunded_count: number | null;
  order_refunded_vnd: number | null;
  created_at: string;
  updated_at: string | null;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface ActiveKeysResponse {
  order_code: string;
  status: string;
  supplier_order_id: string | null;
  delivery_halted: boolean;
  local_keys: OrderKey[];
  upstream_active_keys: ResellKeyItem[];
  upstream_all_keys: ResellKeyItem[];
}

export interface CustomerKeyItem {
  id: string;
  order_code: string;
  product_id: string;
  product_name: string;
  millions: number;
  validity_days: number;
  key_value: string;
  masked_key: string;
  last4: string;
  delivered_at: string | null;
  status: string;
}

export interface CustomerKeysResponse {
  gpt_base_url: string;
  total: number;
  items: CustomerKeyItem[];
}

export interface CustomerDashboardStats {
  total_orders: number;
  delivered_orders: number;
  pending_orders: number;
  total_keys: number;
  total_millions_tokens: number;
  total_spent_vnd: number;
}

export interface CustomerDailySeriesPoint {
  date: string;
  orders_count: number;
  keys_count: number;
  millions_tokens: number;
  spent_vnd: number;
}

export interface PackageBreakdownItem {
  label: string;
  validity_days: number;
  keys_count: number;
  millions_tokens: number;
  spent_vnd: number;
}

export interface CustomerDashboardResponse {
  stats: CustomerDashboardStats;
  daily_series: CustomerDailySeriesPoint[];
  package_breakdown: PackageBreakdownItem[];
  recent_orders: CustomerOrder[];
}

export interface MockProductBrief {
  product_id: string;
  name: string;
  millions: number;
  validity_days: number;
  wholesale_vnd: number;
  retail_vnd: number;
  stock: number;
  enabled: boolean;
  available: boolean;
}

export interface MockOrderBrief {
  id: string;
  request_id: string;
  millions: number;
  validity_days: number;
  quantity: number;
  wholesale_vnd: number;
  debited_usd: number;
  payment_status: string;
  refunded_count: number;
  refunded_vnd: number;
  gone: boolean;
  created_at: string;
}

export interface MockPendingRefundItem {
  id: string;
  request_id: string;
  key_id: string;
  order_id: string;
  masked_key: string;
  status: string;
  mode: string;
  amount_vnd: number;
  amount_usd: number;
  reason: string;
  reject_reason?: string | null;
  created_at: string;
}

export interface MockStateSnapshot {
  mock_base_url: string;
  balance_usd: number;
  balance_vnd: number;
  rate_vnd: number;
  post_orders_count: number;
  post_refunds_count: number;
  queued_order_faults: string[];
  queued_refund_faults: string[];
  products: MockProductBrief[];
  pending_refunds: MockPendingRefundItem[];
  recent_orders: MockOrderBrief[];
}
