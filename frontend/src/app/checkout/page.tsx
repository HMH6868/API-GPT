"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  KeyRound,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "@/components/app-shell";
import { StatusIndicator, getOrderStatusMeta } from "@/components/status-badge";
import { useApp } from "@/components/providers";
import {
  ApiError,
  checkoutOrders,
  getProduct,
  quoteProduct,
  simulatePayment,
} from "@/lib/api";
import {
  clampQuantity,
  formatMillions,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { CustomerOrder, ShopQuoteResponse } from "@/lib/types";

interface QuoteLine {
  product_id: string;
  name: string;
  quantity: number;
  quote: ShopQuoteResponse | null;
  error: string | null;
}

function CheckoutInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const directProductId = searchParams.get("product_id");
  const directQtyRaw = searchParams.get("quantity");

  const {
    user,
    authLoading,
    health,
    cart,
    refreshCart,
    refreshAdminBalance,
    openAuthDialog,
  } = useApp();

  const [lines, setLines] = useState<QuoteLine[]>([]);
  const [quoting, setQuoting] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdOrders, setCreatedOrders] = useState<CustomerOrder[]>([]);
  const [simulatingCode, setSimulatingCode] = useState<string | null>(null);

  const allowSimulation = Boolean(
    health?.allow_payment_simulation ?? health?.mock_mode
  );

  const isDirectMode = Boolean(directProductId);

  const refreshQuotes = useCallback(async () => {
    setQuoting(true);
    setSubmitError(null);
    try {
      if (directProductId) {
        const product = await getProduct(directProductId);
        const parsedQty = directQtyRaw
          ? Number.parseInt(directQtyRaw, 10)
          : 1;
        const qty = clampQuantity(parsedQty, product.max_quantity);
        try {
          const q = await quoteProduct(product.product_id || product.id, qty);
          setLines([
            {
              product_id: product.product_id || product.id,
              name: product.name,
              quantity: qty,
              quote: q,
              error: q.can_buy ? null : translateErrorReason(q.reason),
            },
          ]);
        } catch (err) {
          setLines([
            {
              product_id: product.product_id || product.id,
              name: product.name,
              quantity: qty,
              quote: null,
              error:
                err instanceof ApiError
                  ? translateErrorReason(err.reason, err.message)
                  : "Không thể lấy báo giá cho sản phẩm này.",
            },
          ]);
        }
      } else {
        if (cart.items.length === 0) {
          setLines([]);
          return;
        }
        const results = await Promise.all(
          cart.items.map(async (item): Promise<QuoteLine> => {
            try {
              const q = await quoteProduct(item.product_id, item.quantity);
              return {
                product_id: item.product_id,
                name: item.name,
                quantity: item.quantity,
                quote: q,
                error: q.can_buy ? null : translateErrorReason(q.reason),
              };
            } catch (err) {
              return {
                product_id: item.product_id,
                name: item.name,
                quantity: item.quantity,
                quote: null,
                error:
                  err instanceof ApiError
                    ? translateErrorReason(err.reason, err.message)
                    : "Không thể lấy báo giá.",
              };
            }
          })
        );
        setLines(results);
      }
    } catch (err) {
      setSubmitError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải thông tin đơn hàng."
      );
      setLines([]);
    } finally {
      setQuoting(false);
    }
  }, [directProductId, directQtyRaw, cart.items]);

  useEffect(() => {
    if (authLoading || !user || createdOrders.length > 0) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await refreshQuotes();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, user, createdOrders.length, refreshQuotes]);

  const allBuyable =
    lines.length > 0 && lines.every((l) => l.quote?.can_buy && !l.error);
  const totalVnd = lines.reduce(
    (sum, l) => sum + (l.quote?.total_retail_vnd ?? 0),
    0
  );

  async function handleConfirmOrder() {
    if (!allBuyable) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload = isDirectMode
        ? {
            items: lines.map((l) => ({
              product_id: l.product_id,
              quantity: l.quantity,
            })),
            use_cart: false,
          }
        : { use_cart: true };

      const orders = await checkoutOrders(payload);
      setCreatedOrders(orders);
      if (!isDirectMode) {
        await refreshCart();
      }
      toast.success("Đã tạo đơn hàng. Tiến hành xác nhận thanh toán để nhận khóa");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tạo đơn hàng.";
      setSubmitError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSimulatePayment(orderCode: string) {
    setSimulatingCode(orderCode);
    try {
      const updated = await simulatePayment(orderCode);
      setCreatedOrders((prev) =>
        prev.map((o) => (o.order_code === orderCode ? updated : o))
      );
      if (user?.role === "admin") {
        void refreshAdminBalance();
      }
      toast.success(`Đơn ${orderCode} đã cập nhật trạng thái thanh toán`);
      if (updated.status === "delivered") {
        router.push(`/orders/${encodeURIComponent(orderCode)}`);
      }
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể giả lập thanh toán cho đơn này.";
      toast.error(msg);
    } finally {
      setSimulatingCode(null);
    }
  }

  if (authLoading) {
    return (
      <div className="w-full space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }

  if (!user) {
    return (
      <Card className="w-full p-10 text-center space-y-4 rounded-xl border border-border ring-0">
        <CreditCard
          className="mx-auto size-7 text-muted-foreground"
          strokeWidth={1.5}
        />
        <h2 className="text-lg font-medium text-foreground">
          Đăng nhập để hoàn tất đơn hàng
        </h2>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">
          Khóa API sau khi thanh toán sẽ được gắn cố định với tài khoản của bạn.
        </p>
        <div>
          <Button
            type="button"
            className="h-10 px-6"
            onClick={() =>
              openAuthDialog({
                tab: "login",
                nextPath: directProductId
                  ? `/checkout?product_id=${directProductId}&quantity=${directQtyRaw || 1}`
                  : "/checkout",
              })
            }
          >
            Đăng nhập ngay
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/shop"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" strokeWidth={1.5} />
          <span>Quay lại danh mục gói khóa</span>
        </Link>
        {createdOrders.length === 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5"
            disabled={quoting}
            onClick={() => void refreshQuotes()}
          >
            <RefreshCw
              className="size-3.5 text-muted-foreground"
              strokeWidth={1.5}
            />
            <span>Cập nhật báo giá</span>
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          {createdOrders.length > 0 ? (
        <div className="space-y-4">
          <Alert>
            <CheckCircle2 className="size-4 text-positive" strokeWidth={1.5} />
            <AlertTitle>Đơn hàng đã được khởi tạo</AlertTitle>
            <AlertDescription>
              Hệ thống chỉ gọi cấp khóa từ InfinityAPI sau khi nhận webhook thanh toán hợp lệ đúng mã đơn và đúng số tiền VND.
            </AlertDescription>
          </Alert>

          {createdOrders.map((order) => {
            const statusMeta = getOrderStatusMeta(
              order.status,
              order.delivery_halted
            );
            const isAwaitingPayment =
              order.status === "awaiting_payment" ||
              order.status === "pending_payment";

            return (
              <Card
                key={order.order_code}
                className="rounded-xl border border-border bg-card py-0 ring-0"
              >
                <CardHeader className="border-b border-border p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <CardTitle className="font-mono text-base font-medium">
                        {order.order_code}
                      </CardTitle>
                      <CardDescription className="mt-1 text-xs">
                        {order.product_name} · {formatMillions(order.millions)} ·{" "}
                        {order.validity_days} ngày × {order.quantity} khóa
                      </CardDescription>
                    </div>
                    <StatusIndicator
                      label={statusMeta.label}
                      tone={statusMeta.tone}
                    />
                  </div>
                </CardHeader>

                <CardContent className="p-5 space-y-4">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Số tiền cần thanh toán</span>
                    <span className="font-mono text-lg font-medium tabular-nums text-foreground">
                      {formatVnd(order.retail_total_vnd)}
                    </span>
                  </div>

                  {isAwaitingPayment && (
                    <div className="rounded-lg border border-border bg-secondary/40 p-4 text-xs text-muted-foreground space-y-1.5">
                      <p className="font-medium text-foreground">
                        Hướng dẫn thanh toán
                      </p>
                      <p>
                        Chuyển khoản chính xác{" "}
                        <span className="font-mono text-foreground">
                          {formatVnd(order.retail_total_vnd)}
                        </span>{" "}
                        với nội dung{" "}
                        <span className="font-mono text-foreground">
                          {order.order_code}
                        </span>
                        . Khi cổng thanh toán gửi webhook xác thực, khóa sẽ được cấp tự động.
                      </p>
                    </div>
                  )}
                </CardContent>

                <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-secondary/20 p-4">
                  <Link
                    href={`/orders/${encodeURIComponent(order.order_code)}`}
                    className={cn(
                      buttonVariants({ variant: "outline" }),
                      "h-10"
                    )}
                  >
                    Xem chi tiết đơn hàng
                  </Link>

                  {isAwaitingPayment && allowSimulation && (
                    <Button
                      type="button"
                      className="h-10 gap-2"
                      disabled={simulatingCode === order.order_code}
                      onClick={() => void handleSimulatePayment(order.order_code)}
                    >
                      <CreditCard className="size-4" strokeWidth={1.5} />
                      <span>
                        {simulatingCode === order.order_code
                          ? "Đang xác nhận và cấp khóa..."
                          : "Giả lập thanh toán đã xác nhận"}
                      </span>
                    </Button>
                  )}
                </CardFooter>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          {submitError && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không thể tạo đơn hàng</AlertTitle>
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}

          {quoting ? (
            <Card className="p-6 space-y-4 rounded-xl border border-border ring-0">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-11 w-full" />
            </Card>
          ) : lines.length === 0 ? (
            <Card className="p-8 text-center space-y-3 rounded-xl border border-border ring-0">
              <p className="text-sm font-medium text-foreground">
                Không có gói khóa nào để thanh toán
              </p>
              <p className="text-sm text-muted-foreground">
                Chọn gói khóa trong danh mục để kiểm tra báo giá và thanh toán.
              </p>
              <div>
                <Link
                  href="/shop"
                  className={cn(buttonVariants({ variant: "default" }), "h-10")}
                >
                  Xem danh mục gói khóa
                </Link>
              </div>
            </Card>
          ) : (
            <Card className="rounded-xl border border-border bg-card py-0 ring-0">
              <CardHeader className="border-b border-border p-5">
                <CardTitle className="text-base font-medium">
                  Chi tiết báo giá mới nhất
                </CardTitle>
                <CardDescription className="text-xs">
                  Mỗi mục đều đã được kiểm tra tồn kho trực tiếp trước khi khởi tạo đơn.
                </CardDescription>
              </CardHeader>

              <CardContent className="p-5 divide-y divide-border">
                {lines.map((line) => (
                  <div
                    key={line.product_id}
                    className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-foreground">
                        {line.name}
                      </p>
                      {line.quote && (
                        <p className="font-mono text-xs tabular-nums text-muted-foreground">
                          {formatMillions(line.quote.millions)} ·{" "}
                          {line.quote.validity_days} ngày × {line.quantity} khóa
                        </p>
                      )}
                      {line.error && (
                        <p className="text-xs text-destructive">{line.error}</p>
                      )}
                    </div>

                    <div className="text-left sm:text-right">
                      {line.quote ? (
                        <>
                          <p className="font-mono text-sm font-medium tabular-nums text-foreground">
                            {formatVnd(line.quote.total_retail_vnd)}
                          </p>
                          <p className="font-mono text-xs tabular-nums text-muted-foreground">
                            {formatVnd(line.quote.unit_retail_vnd)} / khóa
                          </p>
                        </>
                      ) : (
                        <span className="text-xs text-destructive">Không khả dụng</span>
                      )}
                    </div>
                  </div>
                ))}
              </CardContent>

              <Separator />

              <CardFooter className="flex flex-col gap-4 bg-secondary/20 p-5">
                <div className="flex w-full items-center justify-between">
                  <span className="text-sm text-muted-foreground">
                    Tổng thanh toán
                  </span>
                  <span className="font-mono text-xl font-medium tabular-nums text-foreground">
                    {formatVnd(totalVnd)}
                  </span>
                </div>

                <Button
                  type="button"
                  className="h-11 w-full"
                  disabled={!allBuyable || submitting}
                  onClick={handleConfirmOrder}
                >
                  {submitting
                    ? "Đang khởi tạo đơn hàng..."
                    : `Tạo đơn hàng (${formatVnd(totalVnd)})`}
                </Button>
              </CardFooter>
            </Card>
          )}
        </div>
      )}
        </div>

        {/* Right Summary & Fulfillment Guide */}
        <aside className="lg:col-span-4 space-y-4">
          <Card className="rounded-xl border border-border bg-card py-0 ring-0">
            <CardHeader className="border-b border-border p-5">
              <CardTitle className="text-sm font-medium">
                Tóm tắt &amp; Quy trình cấp khóa
              </CardTitle>
              <CardDescription className="text-xs">
                Thanh toán được xác thực phía máy chủ trước khi cấp khóa API.
              </CardDescription>
            </CardHeader>

            <CardContent className="p-5 space-y-4">
              {createdOrders.length === 0 && lines.length > 0 && (
                <div className="rounded-lg border border-border bg-secondary/35 p-3.5 space-y-1">
                  <p className="text-xs text-muted-foreground">
                    Tổng tiền dự kiến ({lines.length} dòng sản phẩm)
                  </p>
                  <p className="font-mono text-xl font-medium tabular-nums text-primary">
                    {formatVnd(totalVnd)}
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-foreground">
                  Phương thức hỗ trợ
                </p>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between rounded-lg border border-border bg-secondary/25 px-3 py-2.5">
                    <span className="inline-flex items-center gap-2 text-foreground">
                      <CreditCard className="size-3.5 text-primary" strokeWidth={1.5} />
                      <span>VietQR / Chuyển khoản ngân hàng</span>
                    </span>
                    <span className="font-mono text-[11px] text-positive">Tự động</span>
                  </div>
                  {allowSimulation && (
                    <div className="flex items-center justify-between rounded-lg border border-primary/30 bg-primary/8 px-3 py-2.5">
                      <span className="inline-flex items-center gap-2 text-foreground">
                        <ShieldCheck className="size-3.5 text-primary" strokeWidth={1.5} />
                        <span>Giả lập webhook sandbox</span>
                      </span>
                      <span className="font-mono text-[11px] text-primary">Đang bật</span>
                    </div>
                  )}
                </div>
              </div>

              <Separator />

              <ul className="space-y-2.5 text-xs leading-5 text-muted-foreground">
                <li className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={1.5} />
                  <span>
                    Hệ thống xác minh đúng mã đơn, đúng số tiền VND và chống xử lý lặp khi webhook đến đồng thời.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <KeyRound className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={1.5} />
                  <span>
                    Khóa sau khi cấp được lưu cố định trong mục <strong className="font-medium text-foreground">Khóa API</strong> và <strong className="font-medium text-foreground">Đơn hàng</strong> để xem lại bất cứ lúc nào.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-positive" strokeWidth={1.5} />
                  <span>
                    Thời hạn 30 ngày hoặc 90 ngày của từng khóa chỉ tính từ lần gọi API thành công đầu tiên.
                  </span>
                </li>
              </ul>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <AppShell
      title="Thanh toán"
      subtitle="Xác nhận báo giá trực tiếp và khởi tạo đơn cấp khóa API"
    >
      <Suspense
        fallback={
          <div className="w-full py-8 text-sm text-muted-foreground">
            Đang chuẩn bị trang thanh toán...
          </div>
        }
      >
        <CheckoutInner />
      </Suspense>
    </AppShell>
  );
}
