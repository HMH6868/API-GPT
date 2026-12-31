"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "@/components/app-shell";
import { QuickstartTabs } from "@/components/quickstart-tabs";
import { StatusIndicator, getOrderStatusMeta } from "@/components/status-badge";
import { useApp } from "@/components/providers";
import { ApiError, getOrderDetail, simulatePayment } from "@/lib/api";
import {
  formatDateTime,
  formatMillions,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { CustomerOrder } from "@/lib/types";

export default function CustomerOrderDetailPage() {
  const params = useParams<{ code: string }>();
  const orderCode = decodeURIComponent(params.code || "");
  const { health } = useApp();

  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [simulating, setSimulating] = useState(false);

  const allowSimulation = Boolean(
    health?.allow_payment_simulation ?? health?.mock_mode
  );

  const loadOrder = useCallback(async () => {
    if (!orderCode) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getOrderDetail(orderCode);
      setOrder(data);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải chi tiết đơn hàng."
      );
    } finally {
      setLoading(false);
    }
  }, [orderCode]);

  useEffect(() => {
    if (!orderCode) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await loadOrder();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderCode, loadOrder]);

  async function handleCopyKey(idx: number, keyValue: string) {
    try {
      await navigator.clipboard.writeText(keyValue);
      setCopiedIdx(idx);
      toast.success("Đã sao chép khóa API");
      window.setTimeout(() => {
        setCopiedIdx((prev) => (prev === idx ? null : prev));
      }, 1800);
    } catch {
      toast.error("Không thể sao chép vào bộ nhớ tạm.");
    }
  }

  async function handleCopyAll() {
    if (!order?.keys?.length) return;
    try {
      const text = order.keys.map((k) => k.api_key).join("\n");
      await navigator.clipboard.writeText(text);
      toast.success(`Đã sao chép toàn bộ ${order.keys.length} khóa`);
    } catch {
      toast.error("Không thể sao chép danh sách khóa.");
    }
  }

  async function handleSimulate() {
    if (!order) return;
    setSimulating(true);
    try {
      const updated = await simulatePayment(order.order_code);
      setOrder(updated);
      toast.success("Thanh toán đã được xác nhận");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể giả lập thanh toán.";
      toast.error(msg);
    } finally {
      setSimulating(false);
    }
  }

  const statusMeta = order
    ? getOrderStatusMeta(order.status, order.delivery_halted)
    : null;
  const isAwaitingPayment =
    order?.status === "awaiting_payment" || order?.status === "pending_payment";
  const baseUrl =
    order?.gpt_base_url || health?.gpt_base_url || "https://api.infinityapi.pro/v1";

  return (
    <AppShell
      title={`Đơn hàng ${orderCode}`}
      subtitle="Chi tiết trạng thái thanh toán, kho khóa đã giao và mã mẫu tích hợp"
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-1.5"
          disabled={loading}
          onClick={() => void loadOrder()}
        >
          <RefreshCw
            className="size-3.5 text-muted-foreground"
            strokeWidth={1.5}
          />
          <span className="hidden sm:inline">Cập nhật trạng thái</span>
        </Button>
      }
    >
      <div className="w-full space-y-5">
        <div>
          <Link
            href="/orders"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.5} />
            <span>Quay lại danh sách đơn hàng</span>
          </Link>
        </div>

        {loading ? (
          <div className="space-y-4">
            <Skeleton className="h-36 w-full rounded-xl" />
            <Skeleton className="h-56 w-full rounded-xl" />
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <AlertCircle className="size-4" strokeWidth={1.5} />
            <AlertTitle>Không thể hiển thị đơn hàng</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : order ? (
          <div className="space-y-5">
            {/* Order Summary */}
            <Card className="rounded-xl border border-border bg-card py-0 ring-0">
              <CardHeader className="border-b border-border p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-base font-medium">
                      {order.product_name}
                    </CardTitle>
                    <CardDescription className="mt-1 font-mono text-xs tabular-nums">
                      {formatMillions(order.millions)} · {order.validity_days} ngày ×{" "}
                      {order.quantity} khóa
                    </CardDescription>
                  </div>
                  {statusMeta && (
                    <StatusIndicator
                      label={statusMeta.label}
                      tone={statusMeta.tone}
                    />
                  )}
                </div>
              </CardHeader>

              <CardContent className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">Đơn giá</p>
                  <p className="mt-1 font-mono text-sm font-medium tabular-nums">
                    {formatVnd(order.unit_retail_vnd)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Tổng thanh toán</p>
                  <p className="mt-1 font-mono text-sm font-medium tabular-nums text-primary">
                    {formatVnd(order.retail_total_vnd)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Thời gian tạo</p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-foreground">
                    {formatDateTime(order.created_at)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Thời gian giao khóa</p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-foreground">
                    {formatDateTime(order.delivered_at)}
                  </p>
                </div>
              </CardContent>
            </Card>

            {/* Status-specific banners */}
            {isAwaitingPayment && (
              <Card className="rounded-xl border border-border bg-card p-5 space-y-4 ring-0">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    Đơn hàng đang chờ xác nhận thanh toán
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Thanh toán đúng số tiền{" "}
                    <span className="font-mono text-foreground">
                      {formatVnd(order.retail_total_vnd)}
                    </span>{" "}
                    với mã đơn{" "}
                    <span className="font-mono text-foreground">
                      {order.order_code}
                    </span>
                    . Hệ thống sẽ tự động cấp khóa ngay khi webhook thanh toán được xác thực.
                  </p>
                </div>
                {allowSimulation && (
                  <div>
                    <Button
                      type="button"
                      className="h-10 gap-2"
                      disabled={simulating}
                      onClick={() => void handleSimulate()}
                    >
                      <CreditCard className="size-4" strokeWidth={1.5} />
                      <span>
                        {simulating
                          ? "Đang xác nhận và cấp khóa..."
                          : "Giả lập thanh toán đã xác nhận"}
                      </span>
                    </Button>
                  </div>
                )}
              </Card>
            )}

            {order.delivery_halted && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" strokeWidth={1.5} />
                <AlertTitle>Đã tạm dừng giao khóa tự động</AlertTitle>
                <AlertDescription>
                  Đơn hàng này đang ở trạng thái tạm dừng giao tự động do thay đổi trạng thái khóa từ nhà cung cấp. Quản trị viên sẽ kiểm tra các khóa còn hiệu lực và hỗ trợ trực tiếp.
                </AlertDescription>
              </Alert>
            )}

            {!isAwaitingPayment &&
              !order.delivery_halted &&
              order.status !== "delivered" && (
                <Alert>
                  <Clock className="size-4 text-brand" strokeWidth={1.5} />
                  <AlertTitle>Đơn hàng đang được đối soát</AlertTitle>
                  <AlertDescription>
                    Hệ thống đang kiểm tra trạng thái cấp khóa với nhà cung cấp để đảm bảo không phát sinh trùng đơn. Bạn có thể bấm Cập nhật trạng thái sau ít phút.
                  </AlertDescription>
                </Alert>
              )}

            {/* Key Vault */}
            {!order.delivery_halted && order.keys && order.keys.length > 0 && (
              <Card className="rounded-xl border border-border bg-card py-0 ring-0">
                <CardHeader className="border-b border-border p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <KeyRound className="size-4 text-primary" strokeWidth={1.5} />
                      <div>
                        <CardTitle className="text-base font-medium">
                          Kho khóa API đã giao ({order.keys.length})
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Giữ bí mật khóa API và không chia sẻ công khai trong mã nguồn phía trình duyệt.
                        </CardDescription>
                      </div>
                    </div>
                    {order.keys.length > 1 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 gap-1.5"
                        onClick={() => void handleCopyAll()}
                      >
                        <Copy
                          className="size-3.5 text-muted-foreground"
                          strokeWidth={1.5}
                        />
                        <span>Sao chép tất cả</span>
                      </Button>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="p-5 space-y-3">
                  {order.keys.map((k) => {
                    const isShown = Boolean(revealed[k.key_index]);
                    return (
                      <div
                        key={k.key_index}
                        className="flex flex-col gap-3 rounded-lg border border-border bg-secondary/35 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <span className="text-xs text-muted-foreground">
                            Khóa #{k.key_index + 1}
                          </span>
                          <p className="font-mono text-xs sm:text-sm text-foreground break-all">
                            {isShown ? k.api_key : k.masked_key}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-pressed={isShown}
                            className="h-9 gap-1.5 text-xs"
                            onClick={() =>
                              setRevealed((prev) => ({
                                ...prev,
                                [k.key_index]: !prev[k.key_index],
                              }))
                            }
                          >
                            {isShown ? (
                              <>
                                <EyeOff
                                  className="size-3.5 text-muted-foreground"
                                  strokeWidth={1.5}
                                />
                                <span>Ẩn</span>
                              </>
                            ) : (
                              <>
                                <Eye
                                  className="size-3.5 text-muted-foreground"
                                  strokeWidth={1.5}
                                />
                                <span>Hiện khóa</span>
                              </>
                            )}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-9 gap-1.5 text-xs"
                            onClick={() =>
                              void handleCopyKey(k.key_index, k.api_key)
                            }
                          >
                            {copiedIdx === k.key_index ? (
                              <>
                                <Check
                                  className="size-3.5 text-positive"
                                  strokeWidth={1.5}
                                />
                                <span>Đã chép</span>
                              </>
                            ) : (
                              <>
                                <Copy
                                  className="size-3.5 text-muted-foreground"
                                  strokeWidth={1.5}
                                />
                                <span>Sao chép</span>
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    );
                  })}

                  <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground space-y-1">
                    <p>
                      Base URL:{" "}
                      <span className="font-mono text-foreground">{baseUrl}</span>
                    </p>
                    <p>
                      Lưu ý: Hạn sử dụng {order.validity_days} ngày bắt đầu tính từ lần gọi API thành công đầu tiên của mỗi khóa.
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Quickstart Code Examples */}
            <div className="space-y-3">
              <h2 className="text-base font-medium text-foreground">
                Mã mẫu tích hợp nhanh
              </h2>
              <QuickstartTabs baseUrl={baseUrl} />
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
