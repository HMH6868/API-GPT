"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  KeyRound,
  ReceiptText,
  ShoppingBag,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "@/components/app-shell";
import { StatusIndicator, getOrderStatusMeta } from "@/components/status-badge";

const CustomerUsageChart = dynamic(
  () =>
    import("@/components/customer-usage-chart").then(
      (m) => m.CustomerUsageChart
    ),
  {
    ssr: false,
    loading: () => <Skeleton className="h-[240px] w-full rounded-lg" />,
  }
);

const QuoteDialog = dynamic(
  () => import("@/components/quote-dialog").then((m) => m.QuoteDialog),
  { ssr: false }
);
import { useApp } from "@/components/providers";
import { getMyDashboard, getProducts } from "@/lib/api";
import {
  formatDateTime,
  formatMillions,
  formatVnd,
} from "@/lib/format";
import type {
  CustomerDashboardResponse,
  CustomerProduct,
} from "@/lib/types";

export default function ConsoleOverviewPage() {
  const { user, authLoading, health, openAuthDialog } = useApp();

  const [dashboard, setDashboard] = useState<CustomerDashboardResponse | null>(
    null
  );
  const [products, setProducts] = useState<CustomerProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [quoteProductTarget, setQuoteProductTarget] =
    useState<CustomerProduct | null>(null);
  const [quoteOpen, setQuoteOpen] = useState(false);

  const gptBaseUrl = health?.gpt_base_url || "https://api.infinityapi.pro/v1";

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      try {
        const [prodRes, dashRes] = await Promise.all([
          getProducts().catch(() => [] as CustomerProduct[]),
          user
            ? getMyDashboard().catch(() => null)
            : Promise.resolve<CustomerDashboardResponse | null>(null),
        ]);
        if (!cancelled) {
          setProducts(prodRes);
          setDashboard(dashRes);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, user]);

  const purchasableProducts = useMemo(
    () => products.filter((p) => p.enabled && p.available && p.stock > 0),
    [products]
  );

  const lowestPriceProduct = useMemo(() => {
    if (purchasableProducts.length === 0) return null;
    return purchasableProducts.reduce((best, cur) =>
      cur.retail_vnd < best.retail_vnd ? cur : best
    );
  }, [purchasableProducts]);

  const totalStock = useMemo(
    () => purchasableProducts.reduce((sum, p) => sum + p.stock, 0),
    [purchasableProducts]
  );

  const catalogBreakdown = useMemo(() => {
    const map = new Map<
      number,
      { label: string; count: number; totalMillions: number }
    >();
    for (const p of purchasableProducts) {
      const existing = map.get(p.validity_days) ?? {
        label: `${p.validity_days} ngày`,
        count: 0,
        totalMillions: 0,
      };
      existing.count += 1;
      existing.totalMillions += p.millions;
      map.set(p.validity_days, existing);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, val]) => val);
  }, [purchasableProducts]);

  async function handleCopyBaseUrl() {
    try {
      await navigator.clipboard.writeText(gptBaseUrl);
      setCopiedUrl(true);
      toast.success("Đã sao chép địa chỉ API");
      window.setTimeout(() => setCopiedUrl(false), 1600);
    } catch {
      toast.error("Không thể sao chép địa chỉ API.");
    }
  }

  const stats = dashboard?.stats;
  const breakdownItems = dashboard?.package_breakdown ?? [];
  const maxBreakdownTokens = Math.max(
    1,
    ...breakdownItems.map((b) => b.millions_tokens)
  );
  const recentOrders = dashboard?.recent_orders ?? [];

  return (
    <AppShell
      title="Tổng quan"
      subtitle="Theo dõi khóa API, hạn mức token và trạng thái đơn hàng GPT"
    >
      <div className="space-y-5 animate-quiet-enter">
        {/* Top Info Strip */}
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          {user ? (
            <>
              <div className="flex flex-wrap items-center gap-2.5 text-sm">
                <span className="inline-flex items-center gap-2 text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full bg-positive"
                  />
                  <span>Địa chỉ API</span>
                </span>
                <code className="rounded-md border border-border bg-secondary/60 px-2.5 py-0.5 font-mono text-xs text-foreground">
                  {gptBaseUrl}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => void handleCopyBaseUrl()}
                >
                  {copiedUrl ? (
                    <>
                      <Check className="size-3.5 text-positive" strokeWidth={1.5} />
                      <span>Đã chép</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" strokeWidth={1.5} />
                      <span>Sao chép</span>
                    </>
                  )}
                </Button>
              </div>
              <Link
                href="/shop"
                className={cn(
                  buttonVariants({ variant: "default", size: "sm" }),
                  "h-9 gap-1.5 px-3.5 shrink-0"
                )}
              >
                <ShoppingBag className="size-4" strokeWidth={1.5} />
                <span>Mua thêm gói khóa</span>
              </Link>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full bg-brand"
                />
                <span>
                  Đăng nhập hoặc chọn gói khóa GPT để nhận khóa API ngay sau khi thanh toán.
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 px-3.5"
                  onClick={() => openAuthDialog({ tab: "login" })}
                >
                  Đăng nhập
                </Button>
                <Link
                  href="/shop"
                  className={cn(
                    buttonVariants({ variant: "default", size: "sm" }),
                    "h-9 gap-1.5 px-3.5"
                  )}
                >
                  <span>Mua gói khóa</span>
                  <ArrowRight className="size-3.5" strokeWidth={1.5} />
                </Link>
              </div>
            </>
          )}
        </div>

        {/* 4 KPI Cards */}
        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <Card
                key={idx}
                className="rounded-xl border border-border bg-card p-5 space-y-3 ring-0"
              >
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-8 w-32" />
                <Skeleton className="h-4 w-36" />
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* Card 1: Highlighted Monochrome KPI */}
            <div className="surface-cobalt-kpi flex flex-col justify-between rounded-xl border border-border dark:border-white/15 p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-white/85">
                  {user ? "Khóa đang sở hữu" : "Gói khả dụng"}
                </span>
                <KeyRound className="size-4 text-white/80" strokeWidth={1.5} />
              </div>
              <p className="mt-3 font-mono text-[28px] leading-none font-medium tabular-nums text-white">
                {user ? stats?.total_keys ?? 0 : purchasableProducts.length}
              </p>
              <Link
                href="/shop"
                className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-white/90 hover:text-white underline-offset-4 hover:underline"
              >
                <span>Mua gói khóa</span>
                <ArrowRight className="size-3.5" strokeWidth={1.5} />
              </Link>
            </div>

            {/* Card 2 */}
            <Card className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 ring-0">
              <span className="text-xs text-muted-foreground">
                {user ? "Tổng token đã mua" : "Giá gói khởi điểm"}
              </span>
              <p className="mt-3 font-mono text-[28px] leading-none font-medium tabular-nums text-foreground">
                {user
                  ? `${stats?.total_millions_tokens ?? 0}M token`
                  : lowestPriceProduct
                  ? formatVnd(lowestPriceProduct.retail_vnd)
                  : "—"}
              </p>
              <p className="mt-3 font-mono text-xs tabular-nums text-muted-foreground">
                {user
                  ? "Từ các đơn hàng đã giao khóa"
                  : lowestPriceProduct
                  ? `${formatMillions(lowestPriceProduct.millions)} · ${lowestPriceProduct.validity_days} ngày`
                  : "Đang cập nhật bảng giá"}
              </p>
            </Card>

            {/* Card 3 */}
            <Card className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 ring-0">
              <span className="text-xs text-muted-foreground">
                {user ? "Đơn hàng đã giao" : "Kho sẵn sàng"}
              </span>
              <p className="mt-3 font-mono text-[28px] leading-none font-medium tabular-nums text-foreground">
                {user
                  ? `${stats?.delivered_orders ?? 0} / ${stats?.total_orders ?? 0}`
                  : totalStock}
              </p>
              <p className="mt-3 font-mono text-xs tabular-nums text-muted-foreground">
                {user
                  ? `${stats?.pending_orders ?? 0} đơn đang chờ xử lý`
                  : "Cấp khóa tự động sau xác nhận thanh toán"}
              </p>
            </Card>

            {/* Card 4 */}
            <Card className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 ring-0">
              <span className="text-xs text-muted-foreground">
                {user ? "Tổng chi tiêu" : "Thời hạn từ"}
              </span>
              <p className="mt-3 font-mono text-[28px] leading-none font-medium tabular-nums text-foreground">
                {user ? formatVnd(stats?.total_spent_vnd ?? 0) : "Lần gọi đầu"}
              </p>
              <p className="mt-3 text-xs text-muted-foreground">
                {user
                  ? "Tổng giá trị đơn hàng đã ghi nhận"
                  : "Tính từ yêu cầu API thành công đầu tiên"}
              </p>
            </Card>
          </div>
        )}

        {/* 2-Column Chart Row */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <Card className="rounded-xl border border-border bg-card py-0 ring-0 lg:col-span-7">
            <CardHeader className="border-b border-border p-5">
              <CardTitle className="text-sm font-medium">
                Lượng token &amp; đơn theo thời gian
              </CardTitle>
              <CardDescription className="text-xs">
                Chuỗi 7 ngày gần nhất tính theo số triệu token đã mua.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-5">
              {loading ? (
                <Skeleton className="h-[240px] w-full rounded-lg" />
              ) : (
                <CustomerUsageChart data={dashboard?.daily_series ?? []} />
              )}
            </CardContent>
          </Card>

          <Card className="rounded-xl border border-border bg-card py-0 ring-0 lg:col-span-5">
            <CardHeader className="border-b border-border p-5">
              <CardTitle className="text-sm font-medium">
                Phân bổ theo thời hạn gói
              </CardTitle>
              <CardDescription className="text-xs">
                {user && breakdownItems.length > 0
                  ? "Tỷ trọng token và số khóa theo nhóm thời hạn sử dụng."
                  : "Tổng hợp các nhóm thời hạn gói đang mở bán."}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-5">
              {loading ? (
                <div className="space-y-4">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : user && breakdownItems.length > 0 ? (
                <div className="space-y-4">
                  {breakdownItems.map((item) => {
                    const widthPct = Math.max(
                      8,
                      Math.round(
                        (item.millions_tokens / maxBreakdownTokens) * 100
                      )
                    );
                    return (
                      <div key={item.validity_days} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-foreground">
                            {item.label}
                          </span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {item.keys_count} khóa · {item.millions_tokens}M token ·{" "}
                            {formatVnd(item.spent_vnd)}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : catalogBreakdown.length > 0 ? (
                <div className="space-y-4">
                  {catalogBreakdown.map((item) => {
                    const maxCatalogCount = Math.max(
                      1,
                      ...catalogBreakdown.map((c) => c.count)
                    );
                    const widthPct = Math.max(
                      16,
                      Math.round((item.count / maxCatalogCount) * 100)
                    );
                    return (
                      <div key={item.label} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-foreground">
                            Gói hạn {item.label}
                          </span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {item.count} gói khả dụng
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full rounded-full bg-primary/80"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                  <p className="pt-2 text-xs text-muted-foreground">
                    Sau khi đặt mua gói đầu tiên, mục này sẽ hiển thị tỷ trọng hạn mức token cá nhân của bạn.
                  </p>
                </div>
              ) : (
                <div className="flex h-[200px] items-center justify-center text-sm text-muted-foreground">
                  Chưa có dữ liệu phân bổ gói.
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Bottom 2/3 + 1/3 Row */}
        <div className="deferred-section grid grid-cols-1 gap-5 lg:grid-cols-12">
          <Card className="rounded-xl border border-border bg-card py-0 ring-0 lg:col-span-8 xl:col-span-9">
            <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-border p-5">
              <div>
                <CardTitle className="text-sm font-medium">
                  {user && recentOrders.length > 0
                    ? "Đơn hàng gần đây"
                    : "Gói khóa GPT phổ biến"}
                </CardTitle>
                <CardDescription className="text-xs">
                  {user && recentOrders.length > 0
                    ? "5 đơn hàng mới nhất thuộc tài khoản của bạn."
                    : "Chọn nhanh gói hạn mức để kiểm tra báo giá và đặt mua."}
                </CardDescription>
              </div>

              <Link
                href={user && recentOrders.length > 0 ? "/orders" : "/shop"}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline underline-offset-4 shrink-0"
              >
                <span>
                  {user && recentOrders.length > 0
                    ? "Xem toàn bộ đơn hàng"
                    : "Xem toàn bộ gói khóa"}
                </span>
                <ArrowRight className="size-3.5" strokeWidth={1.5} />
              </Link>
            </CardHeader>

            <CardContent className="p-5">
              {loading ? (
                <div className="space-y-3">
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              ) : user && recentOrders.length > 0 ? (
                <div className="divide-y divide-border">
                  {recentOrders.map((order) => {
                    const statusMeta = getOrderStatusMeta(
                      order.status,
                      order.delivery_halted
                    );
                    return (
                      <Link
                        key={order.order_code}
                        href={`/orders/${encodeURIComponent(order.order_code)}`}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0 transition-colors hover:bg-secondary/30 -mx-2 px-2 rounded-lg"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-medium text-foreground">
                              {order.order_code}
                            </span>
                            <StatusIndicator
                              label={statusMeta.label}
                              tone={statusMeta.tone}
                            />
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground truncate">
                            {order.product_name} · {formatMillions(order.millions)} ×{" "}
                            {order.quantity}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <p className="text-sm font-medium text-foreground">
                            {formatVnd(order.retail_total_vnd)}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {formatDateTime(order.created_at)}
                          </p>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              ) : purchasableProducts.length > 0 ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                  {purchasableProducts.slice(0, 4).map((product) => {
                    const pid = product.product_id || product.id;
                    return (
                      <div
                        key={pid}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-secondary/25 p-4"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-medium text-foreground truncate">
                              {product.name}
                            </p>
                            <span className="font-mono text-xs tabular-nums text-muted-foreground shrink-0">
                              {product.validity_days} ngày
                            </span>
                          </div>
                          <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                            {formatMillions(product.millions)} · Còn {product.stock}
                          </p>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-border">
                          <span className="font-mono text-base font-medium tabular-nums text-foreground">
                            {formatVnd(product.retail_vnd)}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            className="h-8 text-xs"
                            onClick={() => {
                              setQuoteProductTarget(product);
                              setQuoteOpen(true);
                            }}
                          >
                            Xem báo giá
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-10 text-center text-sm text-muted-foreground">
                  Chưa có gói khóa nào sẵn sàng từ hệ thống cung cấp.
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="rounded-xl border border-border bg-card py-0 ring-0 lg:col-span-4 xl:col-span-3">
            <CardHeader className="border-b border-border p-5">
              <CardTitle className="text-sm font-medium">
                Thao tác nhanh
              </CardTitle>
              <CardDescription className="text-xs">
                Truy cập nhanh các khu vực sử dụng thường xuyên.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 p-4">
              <Link
                href="/shop"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "h-10 w-full justify-between px-3.5"
                )}
              >
                <span className="inline-flex items-center gap-2.5">
                  <ShoppingBag className="size-4" strokeWidth={1.5} />
                  <span>Mua gói khóa mới</span>
                </span>
                <ArrowRight className="size-4" strokeWidth={1.5} />
              </Link>

              {[
                {
                  href: "/keys",
                  label: "Xem khóa API của tôi",
                  icon: KeyRound,
                },
                {
                  href: "/orders",
                  label: "Đơn hàng của tôi",
                  icon: ReceiptText,
                },
                {
                  href: "/docs",
                  label: "Hướng dẫn kết nối",
                  icon: BookOpen,
                },
                {
                  href: "/profile",
                  label: "Cài đặt hồ sơ",
                  icon: User,
                },
              ].map((action) => {
                const Icon = action.icon;
                return (
                  <Link
                    key={action.href}
                    href={action.href}
                    className="flex h-10 items-center justify-between rounded-lg border border-border bg-secondary/25 px-3.5 text-sm text-foreground transition-colors hover:bg-secondary/60"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon
                        className="size-4 text-muted-foreground"
                        strokeWidth={1.5}
                      />
                      <span>{action.label}</span>
                    </span>
                    <ArrowRight
                      className="size-3.5 text-muted-foreground"
                      strokeWidth={1.5}
                    />
                  </Link>
                );
              })}
            </CardContent>
          </Card>
        </div>
      </div>

      {quoteOpen && (
        <QuoteDialog
          key={`${quoteProductTarget?.product_id || quoteProductTarget?.id || "none"}-open`}
          product={quoteProductTarget}
          initialQuantity={1}
          open={quoteOpen}
          onOpenChange={setQuoteOpen}
        />
      )}
    </AppShell>
  );
}
