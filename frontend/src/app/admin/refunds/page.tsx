"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  getRefundModeMeta,
  getRefundStatusMeta,
} from "@/components/status-badge";
import {
  ApiError,
  getAdminRefunds,
  reconcileAdminRefund,
} from "@/lib/api";
import {
  formatDateTime,
  formatUsd,
  formatVnd,
  translateErrorReason,
  validateKeyOrRefundSearch,
} from "@/lib/format";
import type { AdminRefundRecord, PaginatedResponse } from "@/lib/types";

export default function AdminRefundsPage() {
  const [statusTab, setStatusTab] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PaginatedResponse<AdminRefundRecord> | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);

  const loadRefunds = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const res = await getAdminRefunds({
        page,
        status: statusTab,
        search: appliedSearch,
      });
      setData(res);
    } catch (err) {
      setFetchError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải lịch sử yêu cầu hoàn tiền."
      );
    } finally {
      setLoading(false);
    }
  }, [page, statusTab, appliedSearch]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await loadRefunds();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadRefunds]);

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const check = validateKeyOrRefundSearch(searchInput, "refunds");
    if (!check.valid) {
      setSearchError(check.error);
      searchRef.current?.focus();
      return;
    }
    setSearchError(null);
    setPage(1);
    setAppliedSearch(check.normalized);
  }

  function handleClearSearch() {
    setSearchInput("");
    setSearchError(null);
    setPage(1);
    setAppliedSearch("");
  }

  async function handleReconcile(requestId: string) {
    setReconcilingId(requestId);
    try {
      const updated = await reconcileAdminRefund(requestId);
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) =>
                item.request_id === requestId ? updated : item
              ),
            }
          : prev
      );
      toast.success("Đã cập nhật đối soát hoàn tiền và ví resell_refund");
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể đối soát yêu cầu hoàn tiền."
      );
    } finally {
      setReconcilingId(null);
    }
  }

  const totalPages = data
    ? Math.max(1, Math.ceil(data.total / Math.max(1, data.page_size)))
    : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="navigation"
          aria-label="Chuyển mục quản lý khóa và hoàn tiền"
          className="inline-flex h-10 items-center rounded-lg border border-border bg-card p-1"
        >
          <Link
            href="/admin/keys"
            className="inline-flex h-8 items-center rounded-md px-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Danh sách khóa
          </Link>
          <span className="inline-flex h-8 items-center rounded-md bg-secondary px-3 text-xs font-medium text-foreground">
            Lịch sử hoàn tiền
          </span>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-2"
          disabled={loading}
          onClick={() => void loadRefunds()}
        >
          <RefreshCw className="size-4 text-muted-foreground" strokeWidth={1.5} />
          <span>Làm mới</span>
        </Button>
      </div>

      {/* Status Tabs & Validated Search */}
      <Card className="rounded-xl border border-border bg-card p-4 space-y-4 ring-0">
        <Tabs
          value={statusTab}
          onValueChange={(v) => {
            setStatusTab(String(v ?? "all"));
            setPage(1);
          }}
        >
          <TabsList className="h-9">
            <TabsTrigger value="all">Tất cả</TabsTrigger>
            <TabsTrigger value="pending">Chờ duyệt</TabsTrigger>
            <TabsTrigger value="approved">Đã duyệt</TabsTrigger>
            <TabsTrigger value="rejected">Từ chối</TabsTrigger>
          </TabsList>
        </Tabs>

        <search>
          <form onSubmit={handleSearchSubmit} noValidate className="space-y-1.5">
            <Label htmlFor="refunds-search-input" className="text-xs">
              Tìm theo 4 ký tự cuối của khóa, UUID đơn hàng hoặc UUID yêu cầu hoàn tiền
            </Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Input
                  ref={searchRef}
                  id="refunds-search-input"
                  name="search"
                  type="search"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={searchInput}
                  placeholder="Nhập 4 ký tự cuối hoặc mã UUID"
                  aria-invalid={Boolean(searchError)}
                  aria-describedby={
                    searchError
                      ? "refunds-search-hint refunds-search-error"
                      : "refunds-search-hint"
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchInput(val);
                    const check = validateKeyOrRefundSearch(val, "refunds");
                    if (!check.valid && val.toLowerCase().includes("sk-")) {
                      setSearchError(check.error);
                    } else if (searchError && check.valid) {
                      setSearchError(null);
                    }
                  }}
                  className="h-10 font-mono text-sm pr-9"
                />
                {searchInput && (
                  <button
                    type="button"
                    aria-label="Xóa bộ lọc tìm kiếm"
                    onClick={handleClearSearch}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-4" strokeWidth={1.5} />
                  </button>
                )}
              </div>
              <Button type="submit" className="h-10 gap-1.5 px-4">
                <Search className="size-4" strokeWidth={1.5} />
                <span>Tìm kiếm</span>
              </Button>
            </div>
            <p id="refunds-search-hint" className="text-xs text-muted-foreground">
              Không nhập khóa API đầy đủ (sk-...) vào ô tìm kiếm.
            </p>
            {searchError && (
              <p
                id="refunds-search-error"
                role="alert"
                className="text-xs text-destructive"
              >
                {searchError}
              </p>
            )}
          </form>
        </search>
      </Card>

      {fetchError && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" strokeWidth={1.5} />
          <AlertTitle>Không tải được lịch sử hoàn tiền</AlertTitle>
          <AlertDescription>{fetchError}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </Card>
      ) : data && data.items.length === 0 ? (
        <Card className="p-10 text-center space-y-2 rounded-xl border border-border ring-0">
          <p className="text-sm font-medium text-foreground">
            Chưa có yêu cầu hoàn tiền nào trong mục này
          </p>
          <p className="text-xs text-muted-foreground">
            Bạn có thể tạo yêu cầu hoàn tiền từ trang Tra cứu khóa và hoàn tiền.
          </p>
        </Card>
      ) : data ? (
        <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
          <Table aria-label="Bảng lịch sử yêu cầu hoàn tiền">
            <TableHeader>
              <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                <TableHead className="px-4">Mã hoàn tiền / Request UUID</TableHead>
                <TableHead className="px-4">Khóa / Đơn hàng</TableHead>
                <TableHead className="px-4 text-right">Số tiền hoàn</TableHead>
                <TableHead className="px-4">Chế độ / Trạng thái</TableHead>
                <TableHead className="px-4">Đối soát ví resell_refund</TableHead>
                <TableHead className="px-4 text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((rec) => {
                const statusMeta = getRefundStatusMeta(rec.status);
                const modeMeta = getRefundModeMeta(rec.mode);
                const isBusy = reconcilingId === rec.request_id;

                return (
                  <TableRow key={rec.request_id}>
                    <TableCell className="px-3">
                      <div
                        title={rec.refund_id || undefined}
                        className="max-w-[150px] xl:max-w-[220px] 2xl:max-w-[300px] truncate font-mono text-xs font-medium text-foreground"
                      >
                        {rec.refund_id || "Chưa có refund_id"}
                      </div>
                      <div
                        title={rec.request_id}
                        className="max-w-[150px] xl:max-w-[220px] 2xl:max-w-[300px] truncate font-mono text-[11px] text-muted-foreground"
                      >
                        req: {rec.request_id}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {formatDateTime(rec.created_at)}
                      </div>
                    </TableCell>

                    <TableCell className="px-3">
                      <div className="font-mono text-xs font-medium text-foreground">
                        {rec.masked_key || "—"}
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        key_id: {String(rec.key_id)}
                      </div>
                      {rec.order_id && (
                        <div
                          title={String(rec.order_id)}
                          className="max-w-[150px] xl:max-w-[220px] 2xl:max-w-[300px] truncate font-mono text-[11px] text-muted-foreground"
                        >
                          order: {String(rec.order_id)}
                        </div>
                      )}
                      {rec.reason && (
                        <div
                          title={rec.reason}
                          className="mt-1 max-w-[180px] xl:max-w-[260px] 2xl:max-w-[340px] truncate text-xs text-muted-foreground"
                        >
                          Lý do: {rec.reason}
                        </div>
                      )}
                    </TableCell>

                    <TableCell className="px-4 text-right font-mono tabular-nums">
                      <div className="text-sm font-medium text-foreground">
                        {formatVnd(rec.amount_vnd)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {formatUsd(rec.amount_usd, 4)}
                      </div>
                    </TableCell>

                    <TableCell className="px-4">
                      <div className="flex flex-col items-start gap-1">
                        <StatusIndicator
                          label={statusMeta.label}
                          tone={statusMeta.tone}
                        />
                        <span className="text-[11px] text-muted-foreground">
                          {modeMeta.label}
                        </span>
                        {rec.reject_reason && (
                          <span className="max-w-[200px] text-[11px] text-destructive whitespace-normal">
                            Từ chối: {rec.reject_reason}
                          </span>
                        )}
                        {rec.last_error_reason && (
                          <span className="font-mono text-[11px] text-destructive">
                            {rec.last_error_reason}
                          </span>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="px-4">
                      <div className="space-y-1 text-xs">
                        {rec.wallet_reconciled ? (
                          <span className="inline-flex items-center gap-1.5 text-positive font-medium">
                            <CheckCircle2 className="size-3.5" strokeWidth={1.5} />
                            <span>Đã khớp ví</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Chưa khớp giao dịch ví</span>
                        )}
                        {rec.wallet_tx_id && (
                          <div className="font-mono text-[11px] text-muted-foreground">
                            tx: {rec.wallet_tx_id}
                          </div>
                        )}
                        {(rec.order_refunded_count != null ||
                          rec.order_refunded_vnd != null) && (
                          <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            Đơn hoàn: {rec.order_refunded_count ?? 0} khóa (
                            {formatVnd(rec.order_refunded_vnd ?? 0)})
                          </div>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="px-4 text-right">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 gap-1.5 text-xs"
                        disabled={isBusy}
                        onClick={() => void handleReconcile(rec.request_id)}
                      >
                        <RefreshCw className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
                        <span>{isBusy ? "Đang đối soát..." : "Đối soát hoàn tiền"}</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
            <span className="font-mono tabular-nums">
              Trang {data.page} / {totalPages} · Tổng {data.total} yêu cầu
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="size-3.5" strokeWidth={1.5} />
                <span>Trước</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <span>Sau</span>
                <ChevronRight className="size-3.5" strokeWidth={1.5} />
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
