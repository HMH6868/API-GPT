const vndFormatter = new Intl.NumberFormat("vi-VN", {
  maximumFractionDigits: 0,
});

const intFormatter = new Intl.NumberFormat("vi-VN", {
  maximumFractionDigits: 0,
});

export function formatVnd(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return "0 ₫";
  return `${vndFormatter.format(Math.round(amount))} ₫`;
}

export function formatUsd(amount: number | null | undefined, digits = 2): string {
  if (amount == null || !Number.isFinite(amount)) return "$0.00";
  const sign = amount < 0 ? "-" : "";
  return `${sign}$${Math.abs(amount).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function formatTokens(tokens: number | null | undefined): string {
  if (tokens == null || !Number.isFinite(tokens)) return "0";
  return intFormatter.format(Math.round(tokens));
}

export function formatMillions(millions: number): string {
  return `${intFormatter.format(millions)} triệu token`;
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  return `${value.toFixed(1)}%`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function formatShortDate(dateStr: string): string {
  if (!dateStr) return "";
  const parts = dateStr.split("-");
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}`;
  }
  return dateStr;
}

export function clampQuantity(value: number, maxQuantity: number): number {
  const cap = Math.min(Math.max(Math.floor(maxQuantity), 0), 100);
  if (cap < 1) return 1;
  if (!Number.isFinite(value)) return 1;
  return Math.min(Math.max(Math.floor(value), 1), cap);
}

export function effectiveMaxQuantity(maxQuantity: number): number {
  return Math.min(Math.max(Math.floor(maxQuantity), 0), 100);
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUFFIX_4_REGEX = /^[a-zA-Z0-9]{4}$/;
const FULL_KEY_REGEX = /sk-[a-zA-Z0-9_-]{6,}/i;
const BEARER_REGEX = /bearer\s+\S+/i;

export function containsFullApiKey(input: string): boolean {
  return FULL_KEY_REGEX.test(input) || BEARER_REGEX.test(input);
}

export function validateKeyOrRefundSearch(
  raw: string,
  kind: "keys" | "refunds" = "keys"
): { valid: boolean; normalized: string; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, normalized: "", error: null };
  }

  if (containsFullApiKey(trimmed)) {
    return {
      valid: false,
      normalized: trimmed,
      error:
        "Không dán khóa API đầy đủ vào ô tìm kiếm. Chỉ nhập 4 ký tự cuối của khóa hoặc mã UUID hợp lệ.",
    };
  }

  if (SUFFIX_4_REGEX.test(trimmed)) {
    return { valid: true, normalized: trimmed, error: null };
  }

  if (trimmed.length === 36 && UUID_REGEX.test(trimmed)) {
    return { valid: true, normalized: trimmed.toLowerCase(), error: null };
  }

  const uuidHint =
    kind === "refunds"
      ? "mã UUID đơn hàng hoặc UUID yêu cầu hoàn tiền"
      : "mã UUID đơn hàng";

  return {
    valid: false,
    normalized: trimmed,
    error: `Chỉ chấp nhận để trống, đúng 4 ký tự cuối của khóa (ví dụ: A1b2) hoặc ${uuidHint}.`,
  };
}

export function validateRefundReason(raw: string): {
  valid: boolean;
  normalized: string;
  error: string | null;
} {
  const trimmed = raw.trim();
  const len = Array.from(trimmed).length;
  if (len === 0) {
    return {
      valid: false,
      normalized: trimmed,
      error: "Nhập lý do hoàn tiền từ 1 đến 300 ký tự.",
    };
  }
  if (len > 300) {
    return {
      valid: false,
      normalized: trimmed,
      error: "Lý do hoàn tiền không vượt quá 300 ký tự.",
    };
  }
  if (containsFullApiKey(trimmed)) {
    return {
      valid: false,
      normalized: trimmed,
      error: "Không đưa khóa API đầy đủ hoặc mã Bearer vào lý do hoàn tiền.",
    };
  }
  return { valid: true, normalized: trimmed, error: null };
}

export function translateErrorReason(
  reason?: string | null,
  fallbackMessage?: string | null
): string {
  switch (reason) {
    case "PRICE_CHANGED":
      return "Giá nhập từ nhà cung cấp vừa thay đổi. Đơn hàng đã tạm dừng để quản trị đối soát lại báo giá mới.";
    case "OUT_OF_STOCK":
      return "Gói khóa tạm hết tồn kho trên hệ thống cung cấp.";
    case "PRODUCT_UNAVAILABLE":
      return "Gói khóa hiện đang tạm ngừng mở bán.";
    case "INSUFFICIENT_BALANCE":
      return "Số dư ví CTV không đủ để cấp khóa cho đơn hàng này.";
    case "ORDER_CONFLICT":
      return "Yêu cầu mua bị xung đột tham số với mã request_id đã tồn tại. Cần đối soát thủ công.";
    case "ORDER_KEYS_UNAVAILABLE":
      return "Không thể đọc danh sách khóa từ đơn nhà cung cấp. Cần kiểm tra thủ công.";
    case "ORDER_NOT_FOUND":
      return "Chưa tìm thấy đơn trên hệ thống nhà cung cấp.";
    case "DELIVERY_HALTED_GONE":
    case "ORDER_GONE":
    case "ORDER_KEYS_GONE":
      return "Đơn hàng đã nhận mã HTTP 410 từ nhà cung cấp. Hệ thống đã dừng giao tự động để quản trị kiểm tra khóa còn hiệu lực.";
    case "REFUND_CHANGED":
      return "Mức sử dụng token hoặc số tiền hoàn của khóa vừa thay đổi. Hãy tải lại báo giá mới trước khi xác nhận.";
    case "REFUND_UNAVAILABLE":
      return "Khóa này hiện không đủ điều kiện hoàn tiền.";
    case "REFUND_CONFLICT":
      return "Khóa đã có yêu cầu hoàn tiền đang xử lý hoặc bị xung đột mã yêu cầu.";
    case "REFUND_DISABLED":
      return "Tính năng hoàn tiền hiện đang bị tắt bởi nhà cung cấp.";
    case "RESELL_KEY_NOT_FOUND":
      return "Không tìm thấy mã khóa trên hệ thống nhà cung cấp.";
    case "FULL_KEY_SEARCH_FORBIDDEN":
      return "Không được nhập khóa API đầy đủ vào ô tìm kiếm. Chỉ nhập 4 ký tự cuối hoặc mã UUID.";
    case "UNAUTHORIZED":
      return "Phiên đăng nhập đã hết hạn hoặc bạn chưa đăng nhập.";
    case "FORBIDDEN":
      return "Bạn không có quyền truy cập chức năng này.";
    default:
      return fallbackMessage || "Đã xảy ra lỗi khi xử lý yêu cầu.";
  }
}
