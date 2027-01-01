import type {
  ActiveKeysResponse,
  AdminOrder,
  AdminOverviewResponse,
  AdminProduct,
  AdminRefundRecord,
  CartResponse,
  CustomerDashboardResponse,
  CustomerKeysResponse,
  CustomerOrder,
  CustomerProduct,
  HealthResponse,
  MockStateSnapshot,
  PaginatedResponse,
  ResellBalance,
  ResellKeyItem,
  ResellKeysListResponse,
  ResellSupplierOrderDetail,
  ResellSupplierOrderItem,
  ResellWalletTransaction,
  ShopQuoteResponse,
  UserPublic,
} from "./types";

export class ApiError extends Error {
  status: number;
  reason: string;
  retryAfterSecs?: number;
  details?: unknown;

  constructor(
    status: number,
    reason: string,
    message: string,
    retryAfterSecs?: number,
    details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.reason = reason;
    this.retryAfterSecs = retryAfterSecs;
    this.details = details;
  }
}

async function apiRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const errObj =
      parsed && typeof parsed === "object" && "error" in parsed
        ? (parsed as {
            error?: {
              reason?: string;
              message?: string;
              retry_after_secs?: number;
              details?: unknown;
            };
          }).error
        : null;

    const retryHeader = res.headers.get("Retry-After");
    const retrySecs =
      errObj?.retry_after_secs ??
      (retryHeader && /^\d+$/.test(retryHeader)
        ? Number.parseInt(retryHeader, 10)
        : undefined);

    throw new ApiError(
      res.status,
      errObj?.reason || `HTTP_${res.status}`,
      errObj?.message || `Yêu cầu thất bại (HTTP ${res.status})`,
      retrySecs,
      errObj?.details
    );
  }

  return parsed as T;
}

function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" ? (val as Record<string, unknown>) : {};
}

// Health
export function getHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/api/health");
}

// Auth
export async function getMe(): Promise<UserPublic | null> {
  try {
    const res = await apiRequest<UserPublic | { user: UserPublic | null }>(
      "/api/auth/me"
    );
    if (!res) return null;
    if ("user" in res) return res.user ?? null;
    return res;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export async function login(payload: {
  email: string;
  password: string;
}): Promise<UserPublic> {
  const res = await apiRequest<UserPublic | { user: UserPublic }>(
    "/api/auth/login",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
  return "user" in res ? res.user : res;
}

export async function register(payload: {
  email: string;
  password: string;
  full_name: string;
}): Promise<UserPublic> {
  const res = await apiRequest<UserPublic | { user: UserPublic }>(
    "/api/auth/register",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
  return "user" in res ? res.user : res;
}

export async function logout(): Promise<void> {
  await apiRequest("/api/auth/logout", { method: "POST" });
}

export async function updateProfile(fullName: string): Promise<UserPublic> {
  const res = await apiRequest<UserPublic | { user: UserPublic }>(
    "/api/auth/profile",
    {
      method: "PATCH",
      body: JSON.stringify({ full_name: fullName }),
    }
  );
  return "user" in res ? res.user : res;
}

export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });
}

// Customer Console (My Keys & Dashboard)
export async function getMyKeys(): Promise<CustomerKeysResponse> {
  const res = await apiRequest<CustomerKeysResponse>("/api/me/keys");
  return {
    ...res,
    items: (res.items ?? []).map((item) => ({
      ...item,
      id: String(item.id),
    })),
  };
}

export function getMyDashboard(): Promise<CustomerDashboardResponse> {
  return apiRequest<CustomerDashboardResponse>("/api/me/dashboard");
}

// Products & Quote
export async function getProducts(): Promise<CustomerProduct[]> {
  const res = await apiRequest<
    CustomerProduct[] | { products: CustomerProduct[] }
  >("/api/products");
  return Array.isArray(res) ? res : res?.products ?? [];
}

export async function getProduct(productId: string): Promise<CustomerProduct> {
  const res = await apiRequest<
    CustomerProduct | { product: CustomerProduct }
  >(`/api/products/${encodeURIComponent(productId)}`);
  return "product" in res ? res.product : res;
}

export function quoteProduct(
  productId: string,
  quantity: number
): Promise<ShopQuoteResponse> {
  return apiRequest<ShopQuoteResponse>(
    `/api/products/${encodeURIComponent(productId)}/quote`,
    {
      method: "POST",
      body: JSON.stringify({ quantity }),
    }
  );
}

// Cart
export function getCart(): Promise<CartResponse> {
  return apiRequest<CartResponse>("/api/cart");
}

export function addCartItem(
  productId: string,
  quantity: number
): Promise<CartResponse> {
  return apiRequest<CartResponse>("/api/cart/items", {
    method: "POST",
    body: JSON.stringify({ product_id: productId, quantity }),
  });
}

export function updateCartItem(
  productId: string,
  quantity: number
): Promise<CartResponse> {
  return apiRequest<CartResponse>(
    `/api/cart/items/${encodeURIComponent(productId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    }
  );
}

export function removeCartItem(productId: string): Promise<CartResponse> {
  return apiRequest<CartResponse>(
    `/api/cart/items/${encodeURIComponent(productId)}`,
    {
      method: "DELETE",
    }
  );
}

export async function clearCart(): Promise<CartResponse> {
  await apiRequest<{ ok: boolean }>("/api/cart", {
    method: "DELETE",
  });
  return {
    items: [],
    total_items: 0,
    total_retail_vnd: 0,
  };
}

// Orders
export async function checkoutOrders(payload: {
  items?: Array<{ product_id: string; quantity: number }>;
  use_cart?: boolean;
}): Promise<CustomerOrder[]> {
  const res = await apiRequest<
    { orders: CustomerOrder[] } | CustomerOrder[]
  >("/api/orders/checkout", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return Array.isArray(res) ? res : res?.orders ?? [];
}

export async function getMyOrders(): Promise<CustomerOrder[]> {
  const res = await apiRequest<
    { orders: CustomerOrder[] } | { items: CustomerOrder[] } | CustomerOrder[]
  >("/api/orders");
  if (Array.isArray(res)) return res;
  if ("orders" in res && Array.isArray(res.orders)) return res.orders;
  if ("items" in res && Array.isArray(res.items)) return res.items;
  return [];
}

export async function getOrderDetail(orderCode: string): Promise<CustomerOrder> {
  const res = await apiRequest<CustomerOrder | { order: CustomerOrder }>(
    `/api/orders/${encodeURIComponent(orderCode)}`
  );
  return "order" in res ? res.order : res;
}

export async function simulatePayment(
  orderCode: string
): Promise<CustomerOrder> {
  const res = await apiRequest<CustomerOrder | { order: CustomerOrder }>(
    `/api/orders/${encodeURIComponent(orderCode)}/simulate-payment`,
    { method: "POST" }
  );
  return "order" in res ? res.order : res;
}

// Admin
export function getAdminBalance(): Promise<ResellBalance> {
  return apiRequest<ResellBalance>("/api/admin/balance");
}

export function getAdminOverview(): Promise<AdminOverviewResponse> {
  return apiRequest<AdminOverviewResponse>("/api/admin/overview");
}

export async function getAdminProducts(): Promise<AdminProduct[]> {
  const res = await apiRequest<AdminProduct[] | { products: AdminProduct[] }>(
    "/api/admin/products"
  );
  return Array.isArray(res) ? res : res?.products ?? [];
}

export async function updateAdminProductPrice(
  productId: string,
  retailVnd: number | null
): Promise<AdminProduct> {
  const res = await apiRequest<AdminProduct | { product: AdminProduct }>(
    `/api/admin/products/${encodeURIComponent(productId)}/price`,
    {
      method: "PUT",
      body: JSON.stringify({ retail_vnd: retailVnd }),
    }
  );
  return "product" in res ? res.product : res;
}

export function getAdminOrders(
  page = 1,
  status = "all"
): Promise<PaginatedResponse<AdminOrder>> {
  const params = new URLSearchParams({
    page: String(page),
    status,
  });
  return apiRequest<PaginatedResponse<AdminOrder>>(
    `/api/admin/orders?${params.toString()}`
  );
}

export async function reconcileAdminOrder(
  orderCode: string
): Promise<AdminOrder> {
  const res = await apiRequest<AdminOrder | { order: AdminOrder }>(
    `/api/admin/orders/${encodeURIComponent(orderCode)}/reconcile`,
    { method: "POST" }
  );
  return "order" in res ? res.order : res;
}

export async function getAdminOrderActiveKeys(
  orderCode: string
): Promise<ActiveKeysResponse> {
  const raw = await apiRequest<ActiveKeysResponse>(
    `/api/admin/orders/${encodeURIComponent(orderCode)}/active-keys`
  );
  const normalizeKeys = (items?: ResellKeyItem[]) =>
    (items ?? []).map((item) => ({
      ...item,
      key_id: String(item.key_id),
      order_id: String(item.order_id),
      pending_id: item.pending_id != null ? String(item.pending_id) : null,
    }));
  return {
    ...raw,
    local_keys: raw.local_keys ?? [],
    upstream_active_keys: normalizeKeys(raw.upstream_active_keys),
    upstream_all_keys: normalizeKeys(raw.upstream_all_keys),
  };
}

export function getAdminSupplierOrders(
  page = 1
): Promise<PaginatedResponse<ResellSupplierOrderItem>> {
  return apiRequest<PaginatedResponse<ResellSupplierOrderItem>>(
    `/api/admin/supplier/orders?page=${page}`
  );
}

export async function getAdminSupplierOrderDetail(
  id: string
): Promise<ResellSupplierOrderDetail> {
  const res = await apiRequest<
    ResellSupplierOrderDetail | { order: ResellSupplierOrderDetail }
  >(`/api/admin/supplier/orders/${encodeURIComponent(id)}`);
  return "order" in res ? res.order : res;
}

export function getAdminWalletTransactions(
  page = 1
): Promise<PaginatedResponse<ResellWalletTransaction>> {
  return apiRequest<PaginatedResponse<ResellWalletTransaction>>(
    `/api/admin/wallet/transactions?page=${page}`
  );
}

export async function getAdminKeys(params: {
  page?: number;
  status?: string;
  search?: string;
}): Promise<ResellKeysListResponse> {
  const qs = new URLSearchParams();
  qs.set("page", String(params.page ?? 1));
  if (params.status) qs.set("status", params.status);
  if (params.search) qs.set("search", params.search);

  const raw = await apiRequest<ResellKeysListResponse>(
    `/api/admin/keys?${qs.toString()}`
  );
  return {
    ...raw,
    items: (raw.items ?? []).map((item) => ({
      ...item,
      key_id: String(item.key_id),
      order_id: String(item.order_id),
      pending_id: item.pending_id != null ? String(item.pending_id) : null,
    })),
  };
}

export async function getAdminKeyQuote(keyId: string): Promise<ResellKeyItem> {
  const raw = await apiRequest<ResellKeyItem | { key: ResellKeyItem }>(
    `/api/admin/keys/${encodeURIComponent(String(keyId))}`
  );
  const item = "key" in raw && asObject(raw).key ? raw.key : (raw as ResellKeyItem);
  return {
    ...item,
    key_id: String(item.key_id),
    order_id: String(item.order_id),
    pending_id: item.pending_id != null ? String(item.pending_id) : null,
  };
}

export async function submitAdminRefund(payload: {
  key_id: string;
  expected_tokens_used: number;
  expected_refund_vnd: number;
  expected_mode: string;
  reason: string;
  confirmed: true;
}): Promise<AdminRefundRecord> {
  const raw = await apiRequest<
    AdminRefundRecord | { refund: AdminRefundRecord }
  >("/api/admin/refunds", {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      key_id: String(payload.key_id),
    }),
  });
  const rec = "refund" in raw && asObject(raw).refund ? raw.refund : (raw as AdminRefundRecord);
  return {
    ...rec,
    key_id: String(rec.key_id),
    refund_id: rec.refund_id != null ? String(rec.refund_id) : null,
    order_id: rec.order_id != null ? String(rec.order_id) : null,
  };
}

export async function getAdminRefunds(params: {
  page?: number;
  status?: string;
  search?: string;
}): Promise<PaginatedResponse<AdminRefundRecord>> {
  const qs = new URLSearchParams();
  qs.set("page", String(params.page ?? 1));
  if (params.status) qs.set("status", params.status);
  if (params.search) qs.set("search", params.search);

  const raw = await apiRequest<PaginatedResponse<AdminRefundRecord>>(
    `/api/admin/refunds?${qs.toString()}`
  );
  return {
    ...raw,
    items: (raw.items ?? []).map((rec) => ({
      ...rec,
      key_id: String(rec.key_id),
      refund_id: rec.refund_id != null ? String(rec.refund_id) : null,
      order_id: rec.order_id != null ? String(rec.order_id) : null,
    })),
  };
}

export async function reconcileAdminRefund(
  requestId: string
): Promise<AdminRefundRecord> {
  const raw = await apiRequest<
    AdminRefundRecord | { refund: AdminRefundRecord }
  >(`/api/admin/refunds/${encodeURIComponent(requestId)}/reconcile`, {
    method: "POST",
  });
  const rec = "refund" in raw && asObject(raw).refund ? raw.refund : (raw as AdminRefundRecord);
  return {
    ...rec,
    key_id: String(rec.key_id),
    refund_id: rec.refund_id != null ? String(rec.refund_id) : null,
    order_id: rec.order_id != null ? String(rec.order_id) : null,
  };
}

// ============================================================================
// Admin Interactive Mock Lab Controls (RESELL_MOCK_MODE=true only)
// ============================================================================

export async function getMockState(): Promise<MockStateSnapshot> {
  return apiRequest<MockStateSnapshot>("/api/admin/mock/state");
}

export async function queueMockOrderFault(
  fault: string
): Promise<MockStateSnapshot> {
  return apiRequest<MockStateSnapshot>("/api/admin/mock/order-fault", {
    method: "POST",
    body: JSON.stringify({ fault }),
  });
}

export async function queueMockRefundFault(
  fault: string
): Promise<MockStateSnapshot> {
  return apiRequest<MockStateSnapshot>("/api/admin/mock/refund-fault", {
    method: "POST",
    body: JSON.stringify({ fault }),
  });
}

export async function setMockBalance(
  balanceUsd: number
): Promise<MockStateSnapshot> {
  return apiRequest<MockStateSnapshot>("/api/admin/mock/balance", {
    method: "POST",
    body: JSON.stringify({ balance_usd: balanceUsd }),
  });
}

export async function updateMockProduct(payload: {
  product_id: string;
  wholesale_vnd?: number;
  stock?: number;
  enabled?: boolean;
  available?: boolean;
}): Promise<MockStateSnapshot> {
  return apiRequest<MockStateSnapshot>("/api/admin/mock/product", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function toggleMockOrderGone(
  supplierOrderId: string,
  gone: boolean
): Promise<MockStateSnapshot> {
  return apiRequest<MockStateSnapshot>(
    `/api/admin/mock/orders/${encodeURIComponent(supplierOrderId)}/gone`,
    {
      method: "POST",
      body: JSON.stringify({ gone }),
    }
  );
}

export async function reviewMockRefund(
  refundId: string,
  action: "approve" | "reject",
  rejectReason?: string
): Promise<{ state: MockStateSnapshot }> {
  return apiRequest<{ state: MockStateSnapshot }>(
    `/api/admin/mock/refunds/${encodeURIComponent(refundId)}/review`,
    {
      method: "POST",
      body: JSON.stringify({
        action,
        reject_reason: rejectReason,
      }),
    }
  );
}

export async function resetMockState(): Promise<MockStateSnapshot> {
  return apiRequest<MockStateSnapshot>("/api/admin/mock/reset", {
    method: "POST",
  });
}
