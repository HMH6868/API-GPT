"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
import { AppShell } from "@/components/app-shell";
import { StatusIndicator } from "@/components/status-badge";
import { useApp } from "@/components/providers";
import { ApiError, getMyKeys } from "@/lib/api";
import {
  formatDateTime,
  formatMillions,
  translateErrorReason,
} from "@/lib/format";
import type { CustomerKeysResponse } from "@/lib/types";

const VALIDITY_FILTER_OPTIONS = [
  { value: "all", label: "Tất cả thời hạn" },
  { value: "30", label: "30 ngày" },
  { value: "90", label: "90 ngày" },
];

export default function MyKeysPage() {
  const { user, authLoading, health, openAuthDialog } = useApp();

  const [data, setData] = useState<CustomerKeysResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [validityFilter, setValidityFilter] = useState("all");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedBaseUrl, setCopiedBaseUrl] = useState(false);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getMyKeys();
      setData(res);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải danh sách khóa API của bạn."
      );
    } finally {
      setLoading(false);
    }
  }, []);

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
      await loadKeys();
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, user, loadKeys]);

  const gptBaseUrl =
    data?.gpt_base_url ||
    health?.gpt_base_url ||
    "https://api.infinityapi.pro/v1";

  const filteredItems = useMemo(() => {
    const list = data?.items ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((item) => {
      if (
        validityFilter !== "all" &&
        String(item.validity_days) !== validityFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.product_name.toLowerCase().includes(q) ||
        item.order_code.toLowerCase().includes(q) ||
        item.last4.toLowerCase().includes(q)
      );
    });
  }, [data, query, validityFilter]);

  async function handleCopyKey(id: string, keyValue: string) {
    try {
      await navigator.clipboard.writeText(keyValue);
      setCopiedId(id);
      toast.success("Đã sao chép khóa API");
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1600);
    } catch {
      toast.error("Không thể sao chép khóa API.");
    }
  }

  async function handleCopyBaseUrl() {
    try {
      await navigator.clipboard.writeText(gptBaseUrl);
      setCopiedBaseUrl(true);
      toast.success("Đã sao chép địa chỉ API");
      window.setTimeout(() => setCopiedBaseUrl(false), 1600);
    } catch {
      toast.error("Không thể sao chép địa chỉ API.");
    }
  }

  return (
    <AppShell
      title="Khóa API"
      subtitle="Quản lý và sao chép các khóa API GPT đã giao cho tài khoản của bạn"
    >
      <div className="space-y-4">
        {/* Base URL Connection Strip */}
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-medium text-muted-foreground">
              Địa chỉ API
            </span>
            <code className="rounded-md border border-border bg-secondary/60 px-2.5 py-1 font-mono text-xs text-foreground break-all">
              {gptBaseUrl}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => void handleCopyBaseUrl()}
            >
              {copiedBaseUrl ? (
                <>
                  <Check className="size-3.5 text-positive" strokeWidth={1.5} />
                  <span>Đã chép</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
                  <span>Sao chép</span>
                </>
              )}
            </Button>
          </div>

          <Link
            href="/docs"
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "h-8 gap-1.5 text-xs shrink-0"
            )}
          >
            <BookOpen className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
            <span>Hướng dẫn kết nối</span>
          </Link>
        </div>

        {/* Toolbar: Search, Validity Filter, Refresh, Buy */}
        <Card className="rounded-xl border border-border bg-card p-3.5 ring-0">
          <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                strokeWidth={1.5}
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm theo tên gói, mã đơn hoặc 4 ký tự cuối của khóa"
                aria-label="Tìm khóa API của tôi"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="h-10 pl-9 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="w-44">
                <Select
                  items={VALIDITY_FILTER_OPTIONS}
                  value={validityFilter}
                  onValueChange={(v) => setValidityFilter(String(v ?? "all"))}
                >
                  <SelectTrigger
                    aria-label="Lọc theo thời hạn gói"
                    className="h-10 w-full"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VALIDITY_FILTER_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {user && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 gap-1.5"
                  disabled={loading}
                  onClick={() => void loadKeys()}
                >
                  <RefreshCw
                    className="size-4 text-muted-foreground"
                    strokeWidth={1.5}
                  />
                  <span>Làm mới</span>
                </Button>
              )}

              <Link
                href="/shop"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "h-10 gap-1.5"
                )}
              >
                <Plus className="size-4" strokeWidth={1.5} />
                <span>Mua thêm khóa</span>
              </Link>
            </div>
          </div>
        </Card>

        {authLoading || loading ? (
          <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </Card>
        ) : !user ? (
          <Card className="rounded-xl border border-border bg-card p-10 text-center space-y-3 ring-0">
            <KeyRound
              className="mx-auto size-7 text-muted-foreground"
              strokeWidth={1.5}
            />
            <p className="text-base font-medium text-foreground">
              Đăng nhập để xem kho khóa API cá nhân
            </p>
            <p className="mx-auto max-w-md text-sm text-muted-foreground">
              Mọi khóa API GPT đã thanh toán và giao thành công đều được lưu trữ riêng theo tài khoản của bạn.
            </p>
            <div className="pt-1">
              <Button
                type="button"
                className="h-10 px-5"
                onClick={() => openAuthDialog({ tab: "login" })}
              >
                Đăng nhập ngay
              </Button>
            </div>
          </Card>
        ) : error ? (
          <Alert variant="destructive">
            <AlertCircle className="size-4" strokeWidth={1.5} />
            <AlertTitle>Không tải được danh sách khóa</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : filteredItems.length === 0 ? (
          <Card className="rounded-xl border border-border bg-card p-10 text-center space-y-3 ring-0">
            <KeyRound
              className="mx-auto size-7 text-muted-foreground"
              strokeWidth={1.5}
            />
            <p className="text-sm font-medium text-foreground">
              {(data?.total ?? 0) === 0
                ? "Bạn chưa có khóa API nào"
                : "Không có khóa nào khớp bộ lọc tìm kiếm"}
            </p>
            <p className="text-xs text-muted-foreground">
              {(data?.total ?? 0) === 0
                ? "Đặt mua gói khóa GPT đầu tiên để nhận khóa ngay sau khi thanh toán."
                : "Thử thay đổi từ khóa tìm kiếm hoặc chọn Tất cả thời hạn."}
            </p>
            {(data?.total ?? 0) === 0 && (
              <div className="pt-1">
                <Link
                  href="/shop"
                  className={cn(buttonVariants({ variant: "default" }), "h-10")}
                >
                  Mua gói khóa ngay
                </Link>
              </div>
            )}
          </Card>
        ) : (
          <>
            {/* Mobile Key Cards (< md) */}
            <div className="space-y-3 md:hidden">
              {filteredItems.map((item) => {
                const isShown = Boolean(revealed[item.id]);
                return (
                  <Card
                    key={item.id}
                    className="rounded-xl border border-border bg-card p-4 space-y-3 ring-0"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">
                          {item.product_name}
                        </p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                          {formatMillions(item.millions)} · {item.validity_days} ngày
                        </p>
                      </div>
                      <StatusIndicator
                        label={item.status === "active" ? "Sẵn sàng" : item.status}
                        tone="positive"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2">
                      <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                        {isShown ? item.key_value : item.masked_key}
                      </code>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-10 text-muted-foreground hover:text-foreground"
                          aria-pressed={isShown}
                          aria-label={isShown ? "Ẩn khóa API" : "Hiện khóa API"}
                          onClick={() =>
                            setRevealed((prev) => ({
                              ...prev,
                              [item.id]: !prev[item.id],
                            }))
                          }
                        >
                          {isShown ? (
                            <EyeOff className="size-4" strokeWidth={1.5} />
                          ) : (
                            <Eye className="size-4" strokeWidth={1.5} />
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-10 text-muted-foreground hover:text-foreground"
                          aria-label="Sao chép khóa API"
                          onClick={() =>
                            void handleCopyKey(item.id, item.key_value)
                          }
                        >
                          {copiedId === item.id ? (
                            <Check
                              className="size-4 text-positive"
                              strokeWidth={1.5}
                            />
                          ) : (
                            <Copy className="size-4" strokeWidth={1.5} />
                          )}
                        </Button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs">
                      <Link
                        href={`/orders/${encodeURIComponent(item.order_code)}`}
                        className="font-mono text-primary hover:underline underline-offset-4"
                      >
                        {item.order_code}
                      </Link>
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {formatDateTime(item.delivered_at)}
                      </span>
                    </div>
                  </Card>
                );
              })}
            </div>

            {/* Desktop Key Table (>= md) */}
            <Card className="hidden md:block overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
            <Table aria-label="Danh sách khóa API đã giao">
              <TableHeader>
                <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                  <TableHead className="px-4">Gói khóa</TableHead>
                  <TableHead className="px-4">Khóa API</TableHead>
                  <TableHead className="px-4 text-right">Hạn mức</TableHead>
                  <TableHead className="px-4 text-right">Thời hạn</TableHead>
                  <TableHead className="px-4">Mã đơn</TableHead>
                  <TableHead className="px-4">Trạng thái</TableHead>
                  <TableHead className="px-4">Thời gian giao</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item) => {
                  const isShown = Boolean(revealed[item.id]);
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="px-4 font-medium text-foreground">
                        {item.product_name}
                      </TableCell>
                      <TableCell className="px-4">
                        <div className="flex items-center gap-1.5">
                          <code className="font-mono text-xs text-foreground">
                            {isShown ? item.key_value : item.masked_key}
                          </code>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7 text-muted-foreground hover:text-foreground"
                            aria-pressed={isShown}
                            aria-label={isShown ? "Ẩn khóa API" : "Hiện khóa API"}
                            onClick={() =>
                              setRevealed((prev) => ({
                                ...prev,
                                [item.id]: !prev[item.id],
                              }))
                            }
                          >
                            {isShown ? (
                              <EyeOff className="size-3.5" strokeWidth={1.5} />
                            ) : (
                              <Eye className="size-3.5" strokeWidth={1.5} />
                            )}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7 text-muted-foreground hover:text-foreground"
                            aria-label="Sao chép khóa API"
                            onClick={() =>
                              void handleCopyKey(item.id, item.key_value)
                            }
                          >
                            {copiedId === item.id ? (
                              <Check
                                className="size-3.5 text-positive"
                                strokeWidth={1.5}
                              />
                            ) : (
                              <Copy className="size-3.5" strokeWidth={1.5} />
                            )}
                          </Button>
                        </div>
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-foreground">
                        {formatMillions(item.millions)}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {item.validity_days} ngày
                      </TableCell>
                      <TableCell className="px-4">
                        <Link
                          href={`/orders/${encodeURIComponent(item.order_code)}`}
                          className="font-mono text-xs text-primary hover:underline underline-offset-4"
                        >
                          {item.order_code}
                        </Link>
                      </TableCell>
                      <TableCell className="px-4">
                        <StatusIndicator
                          label={item.status === "active" ? "Sẵn sàng" : item.status}
                          tone="positive"
                        />
                      </TableCell>
                      <TableCell className="px-4 font-mono text-xs tabular-nums text-muted-foreground">
                        {formatDateTime(item.delivered_at)}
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
