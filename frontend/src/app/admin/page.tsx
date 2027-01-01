"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  ArrowRight,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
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
import { StatusIndicator, getOrderStatusMeta } from "@/components/status-badge";
import { useApp } from "@/components/providers";

const RevenueChart = dynamic(
  () =>
    import("@/components/admin/revenue-chart").then((m) => m.RevenueChart),
  {
    ssr: false,
    loading: () => <Skeleton className="h-[280px] w-full rounded-lg" />,
  }
);
import { ApiError, getAdminOverview } from "@/lib/api";
import {
  formatDateTime,
  formatUsd,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { AdminOverviewResponse } from "@/lib/types";

export default function AdminOverviewPage() {
  const { refreshAdminBalance } = useApp();
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminOverview();
      setData(res);
      void refreshAdminBalance();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải dữ liệu tổng quan đại lý."
      );
    } finally {
      setLoading(false);
    }
  }, [refreshAdminBalance]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await loadOverview();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadOverview]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Dữ liệu tổng hợp trực tiếp từ ví CTV InfinityAPI và sổ cái đơn hàng cửa hàng.
        </p>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-2"
          disabled={loading}
          onClick={() => void loadOverview()}
        >
          <RefreshCw className="size-4 text-muted-foreground" strokeWidth={1.5} />
          <span>Làm mới</span>
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" strokeWidth={1.5} />
          <AlertTitle>Không tải được tổng quan</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <Card key={idx} className="p-5 space-y-2 rounded-xl border border-border ring-0">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-8 w-36" />
                <Skeleton className="h-4 w-44" />
              </Card>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Skeleton className="h-[390px] rounded-xl lg:col-span-8" />
            <Skeleton className="h-[390px] rounded-xl lg:col-span-4" />
          </div>
        </>
      ) : data ? (
        <>
          {data.balance_error && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không đọc được số dư ví CTV từ InfinityAPI</AlertTitle>
              <AlertDescription>{data.balance_error}</AlertDescription>
            </Alert>
          )}

          {/* 4 Compact Uniform Stat Cards (Numbers only, Unslop Pass 7) */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 ring-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Số dư ví CTV</span>
                {data.balance?.topup_url && (
                  <a
                    href={data.balance.topup_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline underline-offset-4"
                  >
                    <span>Nạp ví</span>
                    <ExternalLink className="size-3" strokeWidth={1.5} />
                  </a>
                )}
              </div>
              <p className="mt-2 font-mono text-[28px] leading-none font-medium tabular-nums text-foreground">
                {data.balance ? formatUsd(data.balance.balance_usd, 2) : "—"}
              </p>
              <p className="mt-2 font-mono text-xs tabular-nums text-muted-foreground">
                {data.balance
                  ? `${formatVnd(data.balance.balance_vnd)} · Tỷ giá ${formatVnd(
                      data.balance.rate_vnd
                    )}`
                  : "Chưa kết nối ví"}
              </p>
            </Card>

            <Card className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 ring-0">
              <span className="text-xs text-muted-foreground">Doanh thu bán lẻ</span>
              <p className="mt-2 font-mono text-[28px] leading-none font-medium tabular-nums text-foreground">
                {formatVnd(data.stats.total_retail_revenue_vnd)}
              </p>
              <p className="mt-2 font-mono text-xs tabular-nums text-muted-foreground">
                {data.stats.delivered_orders} / {data.stats.total_orders} đơn đã giao khóa
              </p>
            </Card>

            <Card className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 ring-0">
              <span className="text-xs text-muted-foreground">Lợi nhuận gộp</span>
              <p className="mt-2 font-mono text-[28px] leading-none font-medium tabular-nums text-positive">
                {formatVnd(data.stats.gross_profit_vnd)}
              </p>
              <p className="mt-2 font-mono text-xs tabular-nums text-muted-foreground">
                Chi phí nhập {formatVnd(data.stats.total_wholesale_cost_vnd)} ·{" "}
                {formatUsd(data.stats.total_debited_usd, 2)}
              </p>
            </Card>

            <Card className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 ring-0">
              <span className="text-xs text-muted-foreground">Đơn cần đối soát</span>
              <p className="mt-2 font-mono text-[28px] leading-none font-medium tabular-nums text-foreground">
                {data.stats.attention_orders_count}
              </p>
              <p className="mt-2 font-mono text-xs tabular-nums text-muted-foreground">
                Đã hoàn tiền {formatVnd(data.stats.total_refunded_vnd)}
              </p>
            </Card>
          </div>

          {/* 8/4 Asymmetric Grid: Main Chart + Narrow Attention Orders List */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="rounded-xl border border-border bg-card py-0 ring-0 lg:col-span-8">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border p-5">
                <div>
                  <CardTitle className="text-base font-medium">
                    Doanh thu và chi phí nhập theo ngày
                  </CardTitle>
                  <CardDescription className="text-xs">
                    So sánh doanh thu bán lẻ và giá vốn CTV theo chuỗi đơn hàng gần đây.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-[var(--chart-1)]" />
                    Doanh thu
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-[var(--chart-2)]" />
                    Chi phí nhập
                  </span>
                </div>
              </CardHeader>
              <CardContent className="p-5">
                <RevenueChart data={data.daily_series} />
              </CardContent>
            </Card>

            <Card className="flex flex-col rounded-xl border border-border bg-card py-0 ring-0 lg:col-span-4">
              <CardHeader className="flex flex-row items-center justify-between border-b border-border p-5">
                <div>
                  <CardTitle className="text-base font-medium">
                    Đơn cần xử lý
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Chờ đối soát, tạm dừng 410 hoặc lỗi tồn kho.
                  </CardDescription>
                </div>
                <Link
                  href="/admin/orders"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline underline-offset-4"
                >
                  <span>Tất cả</span>
                  <ArrowRight className="size-3.5" strokeWidth={1.5} />
                </Link>
              </CardHeader>

              <CardContent className="flex-1 p-4">
                {data.attention_orders.length === 0 ? (
                  <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
                    <p className="text-sm font-medium text-foreground">
                      Không có đơn lỗi hoặc treo đối soát
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Mọi đơn hàng đã thanh toán đều đang ở trạng thái ổn định.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    {data.attention_orders.map((order) => {
                      const statusMeta = getOrderStatusMeta(order.status);
                      return (
                        <div key={order.order_code} className="py-3 first:pt-1 last:pb-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-medium text-foreground">
                              {order.order_code}
                            </span>
                            <StatusIndicator
                              label={statusMeta.label}
                              tone={statusMeta.tone}
                            />
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground truncate">
                            {order.product_name} × {order.quantity} · {order.buyer_email}
                          </p>
                          {order.last_error_reason && (
                            <p className="mt-1 font-mono text-[11px] text-destructive truncate">
                              {order.last_error_reason}
                            </p>
                          )}
                          <div className="mt-2 flex items-center justify-between text-xs">
                            <span className="font-mono tabular-nums text-muted-foreground">
                              {formatDateTime(order.updated_at)}
                            </span>
                            <Link
                              href="/admin/orders"
                              className="font-medium text-primary hover:underline underline-offset-4"
                            >
                              Đối soát ngay
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
