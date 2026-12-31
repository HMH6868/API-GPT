"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  getRefundModeMeta,
} from "@/components/status-badge";
import { RefundQuoteDialog } from "@/components/admin/refund-quote-dialog";
import { ApiError, getAdminKeys } from "@/lib/api";
import {
  formatTokens,
  formatVnd,
  translateErrorReason,
  validateKeyOrRefundSearch,
} from "@/lib/format";
import type { ResellKeysListResponse } from "@/lib/types";

const KEY_STATUS_OPTIONS = [
  { value: "all", label: "Tất cả trạng thái" },
  { value: "unused", label: "Chưa dùng (unused)" },
  { value: "active", label: "Đang hoạt động (active)" },
  { value: "exhausted", label: "Đã hết token (exhausted)" },
  { value: "expired", label: "Hết hạn (expired)" },
  { value: "pending", label: "Chờ duyệt hoàn (pending)" },
  { value: "refunded", label: "Đã hoàn tiền (refunded)" },
  { value: "unavailable", label: "Không khả dụng (unavailable)" },
];

export default function AdminKeysPage() {
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [data, setData] = useState<ResellKeysListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const res = await getAdminKeys({
        page,
        status: statusFilter,
        search: appliedSearch,
      });
      setData(res);
    } catch (err) {
      setFetchError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải danh sách khóa đại lý."
      );
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, appliedSearch]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await loadKeys();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadKeys]);

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const check = validateKeyOrRefundSearch(searchInput, "keys");
    if (!check.valid) {
      setSearchError(check.error);
      searchInputRef.current?.focus();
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

  const totalPages = data
    ? Math.max(1, Math.ceil(data.total / Math.max(1, data.page_size)))
    : 1;

  return (
    <div className="space-y-5">
      {/* Top Segmented Switcher & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="navigation"
          aria-label="Chuyển mục quản lý khóa và hoàn tiền"
          className="inline-flex h-10 items-center rounded-lg border border-border bg-card p-1"
        >
          <span className="inline-flex h-8 items-center rounded-md bg-secondary px-3 text-xs font-medium text-foreground">
            Danh sách khóa
          </span>
          <Link
            href="/admin/refunds"
            className="inline-flex h-8 items-center rounded-md px-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Lịch sử hoàn tiền
          </Link>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-2"
          disabled={loading}
          onClick={() => void loadKeys()}
        >
          <RefreshCw
            className="size-4 text-muted-foreground"
            strokeWidth={1.5}
          />
          <span>Làm mới</span>
        </Button>
      </div>

      {/* 4 Horizontal Summary Metric Cards */}
      {data?.summary && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Card className="rounded-xl border border-border bg-card p-4 ring-0">
            <p className="text-xs text-muted-foreground">Tổng số khóa</p>
            <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-foreground">
              {data.summary.total_keys}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Toàn bộ khóa đại lý đã cấp
            </p>
          </Card>

          <Card className="rounded-xl border border-border bg-card p-4 ring-0">
            <p className="text-xs text-muted-foreground">Có thể hoàn</p>
            <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-positive">
              {data.summary.refundable_count}
            </p>
            <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
              Ước tính {formatVnd(data.summary.refundable_vnd)}
            </p>
          </Card>

          <Card className="rounded-xl border border-border bg-card p-4 ring-0">
            <p className="text-xs text-muted-foreground">Chờ duyệt</p>
            <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-warning">
              {data.summary.pending_count}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Đang chờ nhà cung cấp xử lý
            </p>
          </Card>

          <Card className="rounded-xl border border-border bg-card p-4 ring-0">
            <p className="text-xs text-muted-foreground">Đã hoàn tiền</p>
            <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-foreground">
              {data.summary.refunded_count}
            </p>
            <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
              Tổng {formatVnd(data.summary.refunded_vnd)}
            </p>
          </Card>
        </div>
      )}

      {/* Full-Width Search Bar + Status Filter + Blue Tìm Button */}
      <Card className="rounded-xl border border-border bg-card p-4 ring-0">
        <search>
          <form onSubmit={handleSearchSubmit} noValidate className="space-y-2">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
              <div className="relative flex-1">
                <Label htmlFor="keys-search-input" className="sr-only">
                  Tìm khóa API — Có thể nhập 4 ký tự cuối hoặc mã đơn
                </Label>
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  strokeWidth={1.5}
                />
                <Input
                  ref={searchInputRef}
                  id="keys-search-input"
                  name="search"
                  type="search"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={searchInput}
                  placeholder="Tìm khóa API — Có thể nhập 4 ký tự cuối hoặc mã đơn"
                  aria-invalid={Boolean(searchError)}
                  aria-describedby={
                    searchError
                      ? "keys-search-hint keys-search-error"
                      : "keys-search-hint"
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchInput(val);
                    const check = validateKeyOrRefundSearch(val, "keys");
                    if (!check.valid && val.toLowerCase().includes("sk-")) {
                      setSearchError(check.error);
                    } else if (searchError && check.valid) {
                      setSearchError(null);
                    }
                  }}
                  className="h-10 pl-9 pr-9 font-mono text-sm"
                />
                {searchInput && (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm kiếm"
                    onClick={handleClearSearch}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-4" strokeWidth={1.5} />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="w-full sm:w-56">
                  <Label htmlFor="keys-status-select" className="sr-only">
                    Trạng thái khóa
                  </Label>
                  <Select
                    items={KEY_STATUS_OPTIONS}
                    value={statusFilter}
                    onValueChange={(v) => {
                      setStatusFilter(String(v ?? "all"));
                      setPage(1);
                    }}
                  >
                    <SelectTrigger
                      id="keys-status-select"
                      className="h-10 w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {KEY_STATUS_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <Button type="submit" className="h-10 gap-1.5 px-5">
                  <Search className="size-4" strokeWidth={1.5} />
                  <span>Tìm</span>
                </Button>
              </div>
            </div>

            <p id="keys-search-hint" className="text-xs text-muted-foreground">
              Không nhập khóa API đầy đủ (sk-...) vào ô tìm kiếm để bảo vệ bí mật khách hàng.
            </p>
            {searchError && (
              <p
                id="keys-search-error"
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
          <AlertTitle>Không tải được danh sách khóa</AlertTitle>
          <AlertDescription>{fetchError}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </Card>
      ) : data && data.items.length === 0 ? (
        <Card className="p-10 text-center space-y-2 rounded-xl border border-border ring-0">
          <p className="text-sm font-medium text-foreground">
            Không tìm thấy khóa nào phù hợp
          </p>
          <p className="text-xs text-muted-foreground">
            Thử đổi bộ lọc trạng thái hoặc xóa từ khóa tìm kiếm hiện tại.
          </p>
        </Card>
      ) : data ? (
        <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
          <Table aria-label="Danh sách khóa API đã che của đại lý">
            <TableHeader>
              <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                <TableHead className="px-3">Khóa đã che / key_id</TableHead>
                <TableHead className="px-3">Mã đơn (order_id)</TableHead>
                <TableHead className="px-3 min-w-[175px]">
                  Mức sử dụng token
                </TableHead>
                <TableHead className="px-3">Trạng thái</TableHead>
                <TableHead className="px-3 text-right">Hoàn dự kiến</TableHead>
                <TableHead className="px-3 text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((item) => {
                const keyIdStr = String(item.key_id);
                const orderIdStr = String(item.order_id);
                const statusMeta = getKeyStatusMeta(item.status);
                const modeMeta = getRefundModeMeta(item.mode);
                const pct =
                  item.token_limit > 0
                    ? Math.min(
                        100,
                        Math.round((item.tokens_used / item.token_limit) * 100)
                      )
                    : 0;

                return (
                  <TableRow key={keyIdStr}>
                    <TableCell className="px-3">
                      <div className="font-mono text-sm font-medium text-foreground">
                        {item.masked_key}
                      </div>
                      <div className="font-mono text-xs text-muted-foreground">
                        ID: {keyIdStr}
                      </div>
                    </TableCell>
                    <TableCell className="px-3">
                      <span
                        title={orderIdStr}
                        className="block max-w-[140px] xl:max-w-[220px] 2xl:max-w-[300px] truncate font-mono text-xs text-muted-foreground"
                      >
                        {orderIdStr}
                      </span>
                    </TableCell>
                    <TableCell className="px-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
                          <span className="text-foreground">
                            {formatTokens(item.tokens_used)}
                          </span>
                          <span className="text-muted-foreground">
                            / {formatTokens(item.token_limit)} ({pct}%)
                          </span>
                        </div>
                        <Progress value={pct} className="gap-0" />
                      </div>
                    </TableCell>
                    <TableCell className="px-3">
                      <div className="flex flex-col items-start gap-1">
                        <StatusIndicator
                          label={statusMeta.label}
                          tone={statusMeta.tone}
                        />
                        <span className="text-[11px] text-muted-foreground">
                          {modeMeta.label}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="px-3 text-right font-mono tabular-nums">
                      <div className="text-sm font-medium text-foreground">
                        {formatVnd(item.refund_vnd)}
                      </div>
                      {item.block_reason && (
                        <div
                          title={item.block_reason}
                          className="text-[11px] text-muted-foreground max-w-[140px] xl:max-w-[220px] truncate ml-auto"
                        >
                          {item.block_reason}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="px-3 text-right">
                      <Button
                        type="button"
                        variant={item.eligible ? "default" : "outline"}
                        size="sm"
                        className="h-9 gap-1.5 px-2.5 text-xs"
                        onClick={() => {
                          setSelectedKeyId(keyIdStr);
                          setRefundDialogOpen(true);
                        }}
                      >
                        <RotateCcw className="size-3.5" strokeWidth={1.5} />
                        <span>Báo giá hoàn tiền</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
            <span className="font-mono tabular-nums">
              Trang {data.page} / {totalPages} · Tổng {data.total} khóa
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

      <RefundQuoteDialog
        key={`${selectedKeyId ?? "none"}-${refundDialogOpen ? "open" : "closed"}`}
        keyId={selectedKeyId}
        open={refundDialogOpen}
        onOpenChange={setRefundDialogOpen}
        onRefundSubmitted={() => {
          void loadKeys();
        }}
      />
    </div>
  );
}
