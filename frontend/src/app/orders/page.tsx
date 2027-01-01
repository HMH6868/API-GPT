"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, ReceiptText, RefreshCw } from "lucide-react";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "@/components/app-shell";
import { StatusIndicator, getOrderStatusMeta } from "@/components/status-badge";
import { useApp } from "@/components/providers";
import { ApiError, getMyOrders } from "@/lib/api";
import {
  formatDateTime,
  formatMillions,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { CustomerOrder } from "@/lib/types";

export default function CustomerOrdersPage() {
  const { user, authLoading, openAuthDialog } = useApp();
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadOrders() {
    setLoading(true);
    setError(null);
    try {
      const list = await getMyOrders();
      setOrders(list);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải danh sách đơn hàng."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      if (!user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const list = await getMyOrders();
        if (!cancelled) setOrders(list);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? translateErrorReason(err.reason, err.message)
              : "Không thể tải danh sách đơn hàng."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, user]);

  return (
    <AppShell
      title="Đơn hàng"
      subtitle="Theo dõi trạng thái thanh toán, đối soát và mở lại kho khóa đã giao"
      actions={
        user ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Làm mới danh sách đơn hàng"
            className="h-9 gap-1.5"
            disabled={loading}
            onClick={() => void loadOrders()}
          >
            <RefreshCw
              className="size-3.5 text-muted-foreground"
              strokeWidth={1.5}
            />
            <span className="hidden sm:inline">Làm mới</span>
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {authLoading || loading ? (
          <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </Card>
        ) : !user ? (
          <Card className="w-full p-10 text-center space-y-3 rounded-xl border border-border ring-0">
            <ReceiptText
              className="mx-auto size-7 text-muted-foreground"
              strokeWidth={1.5}
            />
            <p className="text-base font-medium text-foreground">
              Đăng nhập để xem đơn hàng
            </p>
            <p className="text-sm text-muted-foreground">
              Lịch sử mua khóa chỉ hiển thị cho chủ sở hữu đơn hàng đã xác thực.
            </p>
            <div className="pt-1">
              <Button
                type="button"
                className="h-10 px-5"
                onClick={() => openAuthDialog({ tab: "login" })}
              >
                Đăng nhập
              </Button>
            </div>
          </Card>
        ) : error ? (
          <Alert variant="destructive">
            <AlertCircle className="size-4" strokeWidth={1.5} />
            <AlertTitle>Lỗi tải dữ liệu</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : orders.length === 0 ? (
          <Card className="p-10 text-center space-y-3 rounded-xl border border-border ring-0">
            <ReceiptText
              className="mx-auto size-6 text-muted-foreground"
              strokeWidth={1.5}
            />
            <p className="text-sm font-medium text-foreground">
              Bạn chưa có đơn hàng nào
            </p>
            <p className="text-sm text-muted-foreground">
              Chọn gói khóa GPT trong danh mục để bắt đầu đặt mua.
            </p>
            <div>
              <Link
                href="/shop"
                className={cn(buttonVariants({ variant: "default" }), "h-10")}
              >
                Mua gói khóa
              </Link>
            </div>
          </Card>
        ) : (
          <>
            {/* Mobile Order Cards (< md) */}
            <div className="space-y-3 md:hidden">
              {orders.map((order) => {
                const statusMeta = getOrderStatusMeta(
                  order.status,
                  order.delivery_halted
                );
                return (
                  <Card
                    key={order.order_code}
                    className="rounded-xl border border-border bg-card p-4 space-y-3 ring-0"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-medium text-foreground">
                          {order.order_code}
                        </p>
                        <p className="mt-1 text-sm font-medium text-foreground">
                          {order.product_name}
                        </p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                          {formatMillions(order.millions)} · {order.validity_days} ngày × {order.quantity}
                        </p>
                      </div>
                      <StatusIndicator
                        label={statusMeta.label}
                        tone={statusMeta.tone}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                      <div className="font-mono tabular-nums">
                        <p className="text-sm font-medium text-foreground">
                          {formatVnd(order.retail_total_vnd)}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {formatDateTime(order.created_at)}
                        </p>
                      </div>
                      <Link
                        href={`/orders/${encodeURIComponent(order.order_code)}`}
                        className={cn(
                          buttonVariants({ variant: "outline", size: "sm" }),
                          "h-10 gap-1.5 px-3.5 text-xs"
                        )}
                      >
                        <span>Mở đơn</span>
                        <ArrowRight className="size-3.5" strokeWidth={1.5} />
                      </Link>
                    </div>
                  </Card>
                );
              })}
            </div>

            {/* Desktop Order Table (>= md) */}
            <Card className="hidden md:block overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
            <Table aria-label="Danh sách đơn hàng của tôi">
              <TableHeader>
                <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                  <TableHead className="px-4">Mã đơn</TableHead>
                  <TableHead className="px-4">Gói khóa</TableHead>
                  <TableHead className="px-4 text-right">Số lượng</TableHead>
                  <TableHead className="px-4 text-right">Tổng tiền</TableHead>
                  <TableHead className="px-4">Trạng thái</TableHead>
                  <TableHead className="px-4">Thời gian tạo</TableHead>
                  <TableHead className="px-4 text-right">Chi tiết</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((order) => {
                  const statusMeta = getOrderStatusMeta(
                    order.status,
                    order.delivery_halted
                  );
                  return (
                    <TableRow key={order.order_code}>
                      <TableCell className="px-4 font-mono text-xs font-medium text-foreground">
                        {order.order_code}
                      </TableCell>
                      <TableCell className="px-4">
                        <div className="text-sm text-foreground">
                          {order.product_name}
                        </div>
                        <div className="font-mono text-xs tabular-nums text-muted-foreground">
                          {formatMillions(order.millions)} · {order.validity_days} ngày
                        </div>
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-sm tabular-nums">
                        {order.quantity}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-sm font-medium tabular-nums">
                        {formatVnd(order.retail_total_vnd)}
                      </TableCell>
                      <TableCell className="px-4">
                        <StatusIndicator
                          label={statusMeta.label}
                          tone={statusMeta.tone}
                        />
                      </TableCell>
                      <TableCell className="px-4 font-mono text-xs tabular-nums text-muted-foreground">
                        {formatDateTime(order.created_at)}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <Link
                          href={`/orders/${encodeURIComponent(order.order_code)}`}
                          className={cn(
                            buttonVariants({ variant: "ghost", size: "sm" }),
                            "h-8 gap-1 text-xs text-primary"
                          )}
                        >
                          <span>Mở đơn</span>
                          <ArrowRight className="size-3.5" strokeWidth={1.5} />
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}
