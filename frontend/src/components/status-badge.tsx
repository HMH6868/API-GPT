import { cn } from "cn";

type Tone = "positive" | "warning" | "destructive" | "info" | "neutral";

const TONE_DOT: Record<Tone, string> = {
  positive: "bg-positive",
  warning: "bg-warning",
  destructive: "bg-destructive",
  info: "bg-brand",
  neutral: "bg-muted-foreground/60",
};

const TONE_SURFACE: Record<Tone, string> = {
  positive: "border-positive/25 bg-positive/8 text-positive",
  warning: "border-warning/25 bg-warning/10 text-warning",
  destructive: "border-destructive/25 bg-destructive/10 text-destructive",
  info: "border-brand/25 bg-brand/10 text-primary",
  neutral: "border-border bg-muted/60 text-muted-foreground",
};

export interface StatusMeta {
  label: string;
  tone: Tone;
}

export function getOrderStatusMeta(status: string, deliveryHalted?: boolean): StatusMeta {
  if (deliveryHalted || status === "delivery_halted_gone") {
    return { label: "Tạm dừng giao khóa", tone: "destructive" };
  }
  switch (status) {
    case "awaiting_payment":
    case "pending_payment":
      return { label: "Chờ thanh toán", tone: "warning" };
    case "paid":
    case "purchasing":
    case "processing_purchase":
    case "pending_reconciliation":
      return { label: "Đang đối soát", tone: "info" };
    case "delivered":
    case "completed":
      return { label: "Đã giao khóa", tone: "positive" };
    case "needs_admin_action":
      return { label: "Cần quản trị xử lý", tone: "destructive" };
    case "manual_reconciliation_required":
      return { label: "Cần đối soát thủ công", tone: "destructive" };
    case "cancelled":
    case "failed":
      return { label: "Đã hủy", tone: "neutral" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export function getKeyStatusMeta(status: string): StatusMeta {
  switch (status) {
    case "unused":
      return { label: "Chưa dùng", tone: "info" };
    case "active":
      return { label: "Đang hoạt động", tone: "positive" };
    case "exhausted":
      return { label: "Đã hết token", tone: "neutral" };
    case "expired":
      return { label: "Hết hạn", tone: "neutral" };
    case "pending":
      return { label: "Chờ duyệt hoàn", tone: "warning" };
    case "refunded":
      return { label: "Đã hoàn tiền", tone: "positive" };
    case "unavailable":
      return { label: "Không khả dụng", tone: "destructive" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export function getRefundStatusMeta(status: string): StatusMeta {
  switch (status) {
    case "pending":
    case "pending_reconciliation":
      return { label: "Chờ duyệt", tone: "warning" };
    case "approved":
      return { label: "Đã duyệt hoàn", tone: "positive" };
    case "rejected":
      return { label: "Từ chối", tone: "destructive" };
    case "failed":
      return { label: "Lỗi gửi yêu cầu", tone: "destructive" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export function getRefundModeMeta(mode: string): StatusMeta {
  switch (mode) {
    case "auto":
      return { label: "Tự động thu hồi", tone: "info" };
    case "review":
      return { label: "Gửi duyệt thủ công", tone: "warning" };
    case "disabled":
      return { label: "Tạm khóa hoàn tiền", tone: "destructive" };
    default:
      return { label: mode, tone: "neutral" };
  }
}

export function StatusIndicator({
  label,
  tone = "neutral",
  variant = "pill",
  className,
}: {
  label: string;
  tone?: Tone;
  variant?: "pill" | "inline";
  className?: string;
}) {
  if (variant === "inline") {
    return (
      <span className={cn("inline-flex items-center gap-2 text-xs text-foreground", className)}>
        <span
          aria-hidden="true"
          className={cn("size-2 shrink-0 rounded-full", TONE_DOT[tone])}
        />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        TONE_SURFACE[tone],
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone])}
      />
      <span>{label}</span>
    </span>
  );
}
