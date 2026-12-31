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
import { SiteHeader } from "@/components/site-header";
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
  const { user, authLoading } = useApp();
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
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />

      <main id="main-content" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-medium tracking-tight text-foreground">
              Đơn hàng của tôi
            </h1>
            <p className="text-sm text-muted-foreground">
              Theo dõi trạng thái thanh toán, đối soát và mở lại kho khóa đã giao bất kỳ lúc nào.
            </p>
          </div>
          {user && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-2"
              disabled={loading}
              onClick={() => void loadOrders()}
            >
              <RefreshCw className="size-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Làm mới</span>
            </Button>
          )}
        </div>

        {authLoading || loading ? (
          <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </Card>
        ) : !user ? (
          <Card className="max-w-lg p-6 space-y-4 rounded-xl border border-border ring-0">
            <p className="text-base font-medium text-foreground">
              Đăng nhập để xem đơn hàng
            </p>
            <p className="text-sm text-muted-foreground">
              Lịch sử mua khóa chỉ hiển thị cho chủ sở hữu đơn hàng đã xác thực.
            </p>
            <Link
              href="/auth?next=%2Forders"
              className={cn(buttonVariants({ variant: "default" }), "h-10")}
            >
              Đăng nhập
            </Link>
          </Card>
        ) : error ? (
          <Alert variant="destructive">
            <AlertCircle className="size-4" strokeWidth={1.5} />
            <AlertTitle>Lỗi tải dữ liệu</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : orders.length === 0 ? (
          <Card className="p-10 text-center space-y-3 rounded-xl border border-border ring-0">
            <ReceiptText className="mx-auto size-6 text-muted-foreground" strokeWidth={1.5} />
            <p className="text-sm font-medium text-foreground">
              Bạn chưa có đơn hàng nào
            </p>
            <p className="text-sm text-muted-foreground">
              Chọn gói khóa GPT từ trang chủ để bắt đầu đặt mua.
            </p>
            <div>
              <Link
                href="/"
                className={cn(buttonVariants({ variant: "default" }), "h-10")}
              >
                Xem danh mục gói khóa
              </Link>
            </div>
          </Card>
        ) : (
          <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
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
        )}
      </main>
    </div>
  );
}
