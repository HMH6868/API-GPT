"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import {
  StatusIndicator,
  getKeyStatusMeta,
  getOrderStatusMeta,
} from "@/components/status-badge";
import {
  ApiError,
  getAdminOrderActiveKeys,
  getAdminOrders,
  getAdminSupplierOrderDetail,
  getAdminSupplierOrders,
  getAdminWalletTransactions,
  reconcileAdminOrder,
} from "@/lib/api";
import {
  formatDateTime,
  formatMillions,
  formatTokens,
  formatUsd,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type {
  ActiveKeysResponse,
  AdminOrder,
  PaginatedResponse,
  ResellSupplierOrderDetail,
  ResellSupplierOrderItem,
  ResellWalletTransaction,
} from "@/lib/types";

const ORDER_STATUS_OPTIONS = [
  { value: "all", label: "Tất cả trạng thái" },
  { value: "attention", label: "Cần chú ý / đối soát" },
  { value: "awaiting_payment", label: "Chờ thanh toán" },
  { value: "pending_reconciliation", label: "Đang đối soát" },
  { value: "delivered", label: "Đã giao khóa" },
  { value: "needs_admin_action", label: "Cần quản trị xử lý" },
  { value: "manual_reconciliation_required", label: "Cần đối soát thủ công" },
  { value: "delivery_halted_gone", label: "Tạm dừng giao (410)" },
];

export default function AdminOrdersPage() {
  const [activeTab, setActiveTab] = useState("shop");

  // Shop orders state
  const [shopStatus, setShopStatus] = useState("all");
  const [shopPage, setShopPage] = useState(1);
  const [shopData, setShopData] =
    useState<PaginatedResponse<AdminOrder> | null>(null);
  const [shopLoading, setShopLoading] = useState(true);
  const [shopError, setShopError] = useState<string | null>(null);
  const [reconcilingCode, setReconcilingCode] = useState<string | null>(null);

  // Active keys dialog state
  const [activeKeysOpen, setActiveKeysOpen] = useState(false);
  const [activeKeysLoading, setActiveKeysLoading] = useState(false);
  const [activeKeysError, setActiveKeysError] = useState<string | null>(null);
  const [activeKeysData, setActiveKeysData] =
    useState<ActiveKeysResponse | null>(null);

  // Supplier orders state
  const [supplierPage, setSupplierPage] = useState(1);
  const [supplierData, setSupplierData] =
    useState<PaginatedResponse<ResellSupplierOrderItem> | null>(null);
  const [supplierLoading, setSupplierLoading] = useState(false);
  const [supplierError, setSupplierError] = useState<string | null>(null);

  // Supplier order detail modal
  const [supplierDetailOpen, setSupplierDetailOpen] = useState(false);
  const [supplierDetailLoading, setSupplierDetailLoading] = useState(false);
  const [supplierDetailError, setSupplierDetailError] = useState<string | null>(
    null
  );
  const [supplierDetail, setSupplierDetail] =
    useState<ResellSupplierOrderDetail | null>(null);

  // Wallet transactions state
  const [walletPage, setWalletPage] = useState(1);
  const [walletData, setWalletData] =
    useState<PaginatedResponse<ResellWalletTransaction> | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  const loadShopOrders = useCallback(async () => {
    setShopLoading(true);
    setShopError(null);
    try {
      const res = await getAdminOrders(shopPage, shopStatus);
      setShopData(res);
    } catch (err) {
      setShopError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải danh sách đơn shop."
      );
    } finally {
      setShopLoading(false);
    }
  }, [shopPage, shopStatus]);

  const loadSupplierOrders = useCallback(async () => {
    setSupplierLoading(true);
    setSupplierError(null);
    try {
      const res = await getAdminSupplierOrders(supplierPage);
      setSupplierData(res);
    } catch (err) {
      setSupplierError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải lịch sử đơn CTV từ InfinityAPI."
      );
    } finally {
      setSupplierLoading(false);
    }
  }, [supplierPage]);

  const loadWalletTx = useCallback(async () => {
    setWalletLoading(true);
    setWalletError(null);
    try {
      const res = await getAdminWalletTransactions(walletPage);
      setWalletData(res);
    } catch (err) {
      setWalletError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải lịch sử giao dịch ví CTV."
      );
    } finally {
      setWalletLoading(false);
    }
  }, [walletPage]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      if (activeTab === "shop") await loadShopOrders();
      else if (activeTab === "supplier") await loadSupplierOrders();
      else if (activeTab === "wallet") await loadWalletTx();
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, loadShopOrders, loadSupplierOrders, loadWalletTx]);

  async function handleReconcileOrder(orderCode: string) {
    setReconcilingCode(orderCode);
    try {
      const updated = await reconcileAdminOrder(orderCode);
      setShopData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) =>
                item.order_code === orderCode ? updated : item
              ),
            }
          : prev
      );
      toast.success(
        `Đã đối soát đơn ${orderCode} — trạng thái: ${
          getOrderStatusMeta(updated.status).label
        }`
      );
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.retryAfterSecs
            ? `${translateErrorReason(err.reason, err.message)} (Thử lại sau ${err.retryAfterSecs} giây)`
            : translateErrorReason(err.reason, err.message)
          : "Không thể đối soát đơn hàng.";
      toast.error(msg);
    } finally {
      setReconcilingCode(null);
    }
  }

  async function handleOpenActiveKeys(orderCode: string) {
    setActiveKeysOpen(true);
    setActiveKeysLoading(true);
    setActiveKeysError(null);
    setActiveKeysData(null);
    try {
      const res = await getAdminOrderActiveKeys(orderCode);
      setActiveKeysData(res);
    } catch (err) {
      setActiveKeysError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể kiểm tra khóa còn hiệu lực."
      );
    } finally {
      setActiveKeysLoading(false);
    }
  }

  async function handleInspectSupplierOrder(id: string) {
    setSupplierDetailOpen(true);
    setSupplierDetailLoading(true);
    setSupplierDetailError(null);
    setSupplierDetail(null);
    try {
      const detail = await getAdminSupplierOrderDetail(id);
      setSupplierDetail(detail);
    } catch (err) {
      setSupplierDetailError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể đọc chi tiết đơn nhà cung cấp."
      );
    } finally {
      setSupplierDetailLoading(false);
    }
  }

  const shopTotalPages = shopData
    ? Math.max(1, Math.ceil(shopData.total / Math.max(1, shopData.page_size)))
    : 1;
  const supplierTotalPages = supplierData
    ? Math.max(
        1,
        Math.ceil(supplierData.total / Math.max(1, supplierData.page_size))
      )
    : 1;
  const walletTotalPages = walletData
    ? Math.max(
        1,
        Math.ceil(walletData.total / Math.max(1, walletData.page_size))
      )
    : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-medium tracking-tight text-foreground">
            Đơn hàng và đối soát
          </h1>
          <p className="text-sm text-muted-foreground">
            Quản trị đơn hàng nội bộ, đối soát trạng thái thanh toán với InfinityAPI và đối chiếu sổ cái ví CTV.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-2"
          onClick={() => {
            if (activeTab === "shop") void loadShopOrders();
            else if (activeTab === "supplier") void loadSupplierOrders();
            else void loadWalletTx();
          }}
        >
          <RefreshCw className="size-4 text-muted-foreground" strokeWidth={1.5} />
          <span>Làm mới</span>
        </Button>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(String(v ?? "shop"))}
        className="space-y-4"
      >
        <TabsList className="h-9">
          <TabsTrigger value="shop">Đơn shop nội bộ</TabsTrigger>
          <TabsTrigger value="supplier">Đơn CTV InfinityAPI</TabsTrigger>
          <TabsTrigger value="wallet">Giao dịch ví</TabsTrigger>
        </TabsList>

        {/* Tab 1: Internal Shop Orders */}
        <TabsContent value="shop" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="w-full sm:w-64">
              <Select
                items={ORDER_STATUS_OPTIONS}
                value={shopStatus}
                onValueChange={(v) => {
                  setShopStatus(String(v ?? "all"));
                  setShopPage(1);
                }}
              >
                <SelectTrigger className="h-10 w-full" aria-label="Lọc trạng thái đơn shop">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ORDER_STATUS_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {shopData && (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                Tổng {shopData.total} đơn hàng
              </span>
            )}
          </div>

          {shopError && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không tải được đơn shop</AlertTitle>
              <AlertDescription>{shopError}</AlertDescription>
            </Alert>
          )}

          {shopLoading ? (
            <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </Card>
          ) : shopData && shopData.items.length === 0 ? (
            <Card className="p-10 text-center text-sm text-muted-foreground rounded-xl border border-border ring-0">
              Không có đơn shop nào khớp bộ lọc trạng thái hiện tại.
            </Card>
          ) : shopData ? (
            <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
              <Table aria-label="Danh sách đơn shop nội bộ">
                <TableHeader>
                  <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                    <TableHead className="px-4">Mã đơn / Request UUID</TableHead>
                    <TableHead className="px-4">Khách hàng / Gói khóa</TableHead>
                    <TableHead className="px-4">Đơn NCC / Trừ ví</TableHead>
                    <TableHead className="px-4 text-right">Bán lẻ / Hoàn tiền</TableHead>
                    <TableHead className="px-4">Trạng thái / Lỗi gần nhất</TableHead>
                    <TableHead className="px-4 text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shopData.items.map((ord) => {
                    const statusMeta = getOrderStatusMeta(ord.status);
                    const isReconciling = reconcilingCode === ord.order_code;
                    const canReconcile = ord.status !== "awaiting_payment";

                    return (
                      <TableRow key={ord.order_code}>
                        <TableCell className="px-3">
                          <div className="font-mono text-xs font-medium text-foreground">
                            {ord.order_code}
                          </div>
                          <div
                            title={ord.request_id}
                            className="max-w-[140px] truncate font-mono text-[11px] text-muted-foreground"
                          >
                            req: {ord.request_id}
                          </div>
                          <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {formatDateTime(ord.created_at)}
                          </div>
                        </TableCell>

                        <TableCell className="px-4">
                          <div className="text-sm text-foreground">
                            {ord.product_name} × {ord.quantity}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {ord.buyer_name} ({ord.buyer_email})
                          </div>
                          <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {formatMillions(ord.millions)} · {ord.validity_days}d · Giá nhập{" "}
                            {formatVnd(ord.wholesale_vnd)}
                          </div>
                        </TableCell>

                        <TableCell className="px-4 font-mono text-xs tabular-nums">
                          <div className="text-foreground">
                            {ord.supplier_order_id || "—"}
                          </div>
                          <div className="text-muted-foreground">
                            {ord.debited_usd != null
                              ? formatUsd(ord.debited_usd, 4)
                              : "Chưa trừ ví"}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Thử mua: {ord.purchase_attempts}
                          </div>
                        </TableCell>

                        <TableCell className="px-4 text-right font-mono tabular-nums">
                          <div className="text-sm font-medium text-foreground">
                            {formatVnd(ord.retail_total_vnd)}
                          </div>
                          {ord.refunded_count > 0 || ord.refunded_vnd > 0 ? (
                            <div className="text-xs text-positive">
                              Hoàn {ord.refunded_count} khóa ({formatVnd(ord.refunded_vnd)})
                            </div>
                          ) : (
                            <div className="text-xs text-muted-foreground">
                              Chưa hoàn tiền
                            </div>
                          )}
                        </TableCell>

                        <TableCell className="px-4">
                          <div className="flex flex-col items-start gap-1">
                            <StatusIndicator
                              label={statusMeta.label}
                              tone={statusMeta.tone}
                            />
                            {ord.last_error_reason && (
                              <span className="font-mono text-[11px] text-destructive">
                                {ord.last_error_reason}
                              </span>
                            )}
                            {ord.last_error_message && (
                              <span className="max-w-[220px] whitespace-normal text-[11px] text-muted-foreground">
                                {ord.last_error_message}
                              </span>
                            )}
                          </div>
                        </TableCell>

                        <TableCell className="px-4 text-right">
                          <div className="flex flex-col items-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 gap-1.5 text-xs"
                              disabled={!canReconcile || isReconciling}
                              onClick={() =>
                                void handleReconcileOrder(ord.order_code)
                              }
                            >
                              <RefreshCw className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
                              <span>
                                {isReconciling ? "Đang đối soát..." : "Đối soát ngay"}
                              </span>
                            </Button>

                            {(ord.status === "delivery_halted_gone" ||
                              ord.status === "delivered" ||
                              ord.supplier_order_id) && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8 gap-1.5 text-xs text-primary"
                                onClick={() =>
                                  void handleOpenActiveKeys(ord.order_code)
                                }
                              >
                                <KeyRound className="size-3.5" strokeWidth={1.5} />
                                <span>Xem khóa còn hiệu lực</span>
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">
                  Trang {shopData.page} / {shopTotalPages}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1"
                    disabled={shopPage <= 1 || shopLoading}
                    onClick={() => setShopPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="size-3.5" strokeWidth={1.5} />
                    <span>Trước</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1"
                    disabled={shopPage >= shopTotalPages || shopLoading}
                    onClick={() =>
                      setShopPage((p) => Math.min(shopTotalPages, p + 1))
                    }
                  >
                    <span>Sau</span>
                    <ChevronRight className="size-3.5" strokeWidth={1.5} />
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}
        </TabsContent>

        {/* Tab 2: InfinityAPI Supplier Orders */}
        <TabsContent value="supplier" className="space-y-4">
          {supplierError && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không tải được đơn CTV trên InfinityAPI</AlertTitle>
              <AlertDescription>{supplierError}</AlertDescription>
            </Alert>
          )}

          {supplierLoading ? (
            <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-12 w-full" />
            </Card>
          ) : supplierData && supplierData.items.length === 0 ? (
            <Card className="p-10 text-center text-sm text-muted-foreground rounded-xl border border-border ring-0">
              Chưa có đơn hàng đại lý nào trên InfinityAPI.
            </Card>
          ) : supplierData ? (
            <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
              <Table aria-label="Lịch sử đơn CTV trên InfinityAPI">
                <TableHeader>
                  <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                    <TableHead className="px-4">Mã đơn NCC / Request ID</TableHead>
                    <TableHead className="px-4">Gói / Số lượng</TableHead>
                    <TableHead className="px-4 text-right">Giá nhập / Trừ ví</TableHead>
                    <TableHead className="px-4">Thanh toán</TableHead>
                    <TableHead className="px-4 text-right">Đã hoàn</TableHead>
                    <TableHead className="px-4 text-right">Chi tiết</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {supplierData.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="px-4">
                        <div className="font-mono text-xs font-medium text-foreground">
                          {item.id}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          req: {item.request_id}
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                          {formatDateTime(item.created_at)}
                        </div>
                      </TableCell>
                      <TableCell className="px-4 font-mono text-xs tabular-nums">
                        {formatMillions(item.millions)} · {item.validity_days}d ×{" "}
                        {item.quantity}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono tabular-nums">
                        <div className="text-sm text-foreground">
                          {formatVnd(item.wholesale_vnd * item.quantity)}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {formatUsd(item.debited_usd, 4)}
                        </div>
                      </TableCell>
                      <TableCell className="px-4">
                        <StatusIndicator
                          label={item.payment_status === "paid" ? "Đã thanh toán" : item.payment_status}
                          tone={item.payment_status === "paid" ? "positive" : "warning"}
                        />
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {item.refunded_count > 0
                          ? `${item.refunded_count} khóa (${formatVnd(item.refunded_vnd)})`
                          : "—"}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 gap-1.5 text-xs text-primary"
                          onClick={() => void handleInspectSupplierOrder(item.id)}
                        >
                          <Eye className="size-3.5" strokeWidth={1.5} />
                          <span>Xem</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">
                  Trang {supplierData.page} / {supplierTotalPages} · Tổng{" "}
                  {supplierData.total} đơn
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1"
                    disabled={supplierPage <= 1 || supplierLoading}
                    onClick={() => setSupplierPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="size-3.5" strokeWidth={1.5} />
                    <span>Trước</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1"
                    disabled={
                      supplierPage >= supplierTotalPages || supplierLoading
                    }
                    onClick={() =>
                      setSupplierPage((p) => Math.min(supplierTotalPages, p + 1))
                    }
                  >
                    <span>Sau</span>
                    <ChevronRight className="size-3.5" strokeWidth={1.5} />
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}
        </TabsContent>

        {/* Tab 3: Wallet Transactions */}
        <TabsContent value="wallet" className="space-y-4">
          {walletError && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không tải được giao dịch ví</AlertTitle>
              <AlertDescription>{walletError}</AlertDescription>
            </Alert>
          )}

          {walletLoading ? (
            <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-12 w-full" />
            </Card>
          ) : walletData && walletData.items.length === 0 ? (
            <Card className="p-10 text-center text-sm text-muted-foreground rounded-xl border border-border ring-0">
              Chưa có giao dịch ví CTV nào được ghi nhận.
            </Card>
          ) : walletData ? (
            <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
              <Table aria-label="Sổ cái giao dịch ví CTV InfinityAPI">
                <TableHeader>
                  <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                    <TableHead className="px-4">Mã giao dịch / Thời gian</TableHead>
                    <TableHead className="px-4">Loại</TableHead>
                    <TableHead className="px-4">Mã đơn liên quan</TableHead>
                    <TableHead className="px-4">Diễn giải</TableHead>
                    <TableHead className="px-4 text-right">Biến động</TableHead>
                    <TableHead className="px-4 text-right">Số dư sau GD</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {walletData.items.map((tx) => {
                    const isCredit = tx.amount_usd >= 0;
                    return (
                      <TableRow key={tx.id}>
                        <TableCell className="px-4">
                          <div className="font-mono text-xs font-medium text-foreground">
                            {tx.id}
                          </div>
                          <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {formatDateTime(tx.created_at)}
                          </div>
                        </TableCell>
                        <TableCell className="px-4">
                          <StatusIndicator
                            label={
                              tx.type === "resell_refund"
                                ? "Hoàn tiền (resell_refund)"
                                : tx.type === "resell_purchase" ||
                                  tx.type === "resell_order"
                                ? `Mua đơn (${tx.type})`
                                : tx.type
                            }
                            tone={
                              tx.type === "resell_refund"
                                ? "positive"
                                : tx.type === "resell_purchase" ||
                                  tx.type === "resell_order"
                                ? "info"
                                : "neutral"
                            }
                          />
                        </TableCell>
                        <TableCell className="px-4 font-mono text-xs text-muted-foreground">
                          {tx.order_id || "—"}
                        </TableCell>
                        <TableCell className="px-4 text-xs text-muted-foreground max-w-[260px] whitespace-normal">
                          {tx.description}
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono tabular-nums">
                          <div
                            className={
                              isCredit
                                ? "text-sm font-medium text-positive"
                                : "text-sm font-medium text-foreground"
                            }
                          >
                            {isCredit ? "+" : ""}
                            {formatUsd(tx.amount_usd, 4)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {isCredit ? "+" : ""}
                            {formatVnd(tx.amount_vnd)}
                          </div>
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-sm tabular-nums text-foreground">
                          {formatUsd(tx.balance_after_usd, 4)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">
                  Trang {walletData.page} / {walletTotalPages} · Tổng{" "}
                  {walletData.total} giao dịch
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1"
                    disabled={walletPage <= 1 || walletLoading}
                    onClick={() => setWalletPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="size-3.5" strokeWidth={1.5} />
                    <span>Trước</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1"
                    disabled={walletPage >= walletTotalPages || walletLoading}
                    onClick={() =>
                      setWalletPage((p) => Math.min(walletTotalPages, p + 1))
                    }
                  >
                    <span>Sau</span>
                    <ChevronRight className="size-3.5" strokeWidth={1.5} />
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}
        </TabsContent>
      </Tabs>

      {/* Active Keys Inspection Dialog (especially for 410-halted orders) */}
      <Dialog open={activeKeysOpen} onOpenChange={setActiveKeysOpen}>
        <DialogContent className="sm:max-w-2xl p-6 max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-lg font-medium">
              Kiểm tra khóa còn hiệu lực
            </DialogTitle>
            <DialogDescription className="text-sm">
              Dành cho quản trị viên kiểm tra danh sách khóa còn hiệu lực trên hệ thống nhà cung cấp khi đơn bị tạm dừng giao tự động (HTTP 410).
            </DialogDescription>
          </DialogHeader>

          {activeKeysLoading ? (
            <div className="space-y-3 py-4">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : activeKeysError ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không tải được danh sách khóa</AlertTitle>
              <AlertDescription>{activeKeysError}</AlertDescription>
            </Alert>
          ) : activeKeysData ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-4 py-3 text-xs">
                <div className="font-mono">
                  <span className="text-foreground font-medium">
                    {activeKeysData.order_code}
                  </span>
                  {activeKeysData.supplier_order_id && (
                    <span className="ml-2 text-muted-foreground">
                      NCC: {activeKeysData.supplier_order_id}
                    </span>
                  )}
                </div>
                <StatusIndicator
                  label={
                    getOrderStatusMeta(
                      activeKeysData.status,
                      activeKeysData.delivery_halted
                    ).label
                  }
                  tone={
                    getOrderStatusMeta(
                      activeKeysData.status,
                      activeKeysData.delivery_halted
                    ).tone
                  }
                />
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-foreground">
                  Khóa còn hiệu lực phía nhà cung cấp (
                  {activeKeysData.upstream_active_keys.length})
                </p>
                {activeKeysData.upstream_active_keys.length === 0 ? (
                  <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
                    Không tìm thấy khóa nào ở trạng thái unused hoặc active trên hệ thống nhà cung cấp.
                  </p>
                ) : (
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {activeKeysData.upstream_active_keys.map((k) => {
                      const km = getKeyStatusMeta(k.status);
                      return (
                        <div
                          key={String(k.key_id)}
                          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                        >
                          <div className="font-mono">
                            <span className="text-foreground font-medium">
                              {k.masked_key}
                            </span>
                            <span className="ml-2 text-muted-foreground">
                              key_id: {String(k.key_id)}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono tabular-nums text-muted-foreground">
                              {formatTokens(k.tokens_used)} /{" "}
                              {formatTokens(k.token_limit)}
                            </span>
                            <StatusIndicator label={km.label} tone={km.tone} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-foreground">
                  Khóa đã lưu trong kho nội bộ ({activeKeysData.local_keys.length})
                </p>
                {activeKeysData.local_keys.length === 0 ? (
                  <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
                    Chưa có khóa nào được lưu cục bộ cho đơn này.
                  </p>
                ) : (
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {activeKeysData.local_keys.map((lk) => (
                      <div
                        key={lk.key_index}
                        className="flex items-center justify-between px-3.5 py-2 font-mono text-xs"
                      >
                        <span className="text-muted-foreground">
                          #{lk.key_index + 1}
                        </span>
                        <span className="text-foreground">{lk.masked_key}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          <DialogFooter className="mx-0 mb-0 border-t border-border bg-transparent px-0 pt-4 pb-0">
            <Button
              type="button"
              variant="outline"
              className="h-10"
              onClick={() => setActiveKeysOpen(false)}
            >
              Đóng
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Supplier Order Detail Dialog */}
      <Dialog open={supplierDetailOpen} onOpenChange={setSupplierDetailOpen}>
        <DialogContent className="sm:max-w-lg p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-medium">
              Chi tiết đơn CTV trên InfinityAPI
            </DialogTitle>
            <DialogDescription className="text-sm">
              Dữ liệu trả về trực tiếp từ GET /orders/&#123;id&#125;.
            </DialogDescription>
          </DialogHeader>

          {supplierDetailLoading ? (
            <div className="space-y-3 py-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : supplierDetailError ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không đọc được chi tiết đơn</AlertTitle>
              <AlertDescription>{supplierDetailError}</AlertDescription>
            </Alert>
          ) : supplierDetail ? (
            <dl className="grid grid-cols-2 gap-y-2.5 text-sm">
              <dt className="text-muted-foreground">Mã đơn NCC</dt>
              <dd className="text-right font-mono text-xs text-foreground">
                {supplierDetail.id}
              </dd>

              <dt className="text-muted-foreground">Request UUID</dt>
              <dd className="text-right font-mono text-xs text-foreground break-all">
                {supplierDetail.request_id}
              </dd>

              <dt className="text-muted-foreground">Cấu hình gói</dt>
              <dd className="text-right font-mono text-xs tabular-nums text-foreground">
                {formatMillions(supplierDetail.millions)} ·{" "}
                {supplierDetail.validity_days}d × {supplierDetail.quantity}
              </dd>

              <dt className="text-muted-foreground">Đơn giá nhập</dt>
              <dd className="text-right font-mono text-xs tabular-nums text-foreground">
                {formatVnd(supplierDetail.wholesale_vnd)}
              </dd>

              <dt className="text-muted-foreground">Đã trừ ví CTV</dt>
              <dd className="text-right font-mono text-xs tabular-nums text-foreground">
                {formatUsd(supplierDetail.debited_usd, 4)}
              </dd>

              <dt className="text-muted-foreground">Đã hoàn tiền</dt>
              <dd className="text-right font-mono text-xs tabular-nums text-foreground">
                {supplierDetail.refunded_count} khóa (
                {formatVnd(supplierDetail.refunded_vnd)})
              </dd>
            </dl>
          ) : null}

          <DialogFooter className="mx-0 mb-0 border-t border-border bg-transparent px-0 pt-4 pb-0">
            <Button
              type="button"
              variant="outline"
              className="h-10"
              onClick={() => setSupplierDetailOpen(false)}
            >
              Đóng
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
