"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FlaskConical,
  RefreshCw,
  RotateCcw,
  Terminal,
  Trash2,
  Wallet,
  XCircle,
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
import { Input } from "@/components/ui/input";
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
import { StatusIndicator } from "@/components/status-badge";
import { useApp } from "@/components/providers";
import {
  ApiError,
  getMockState,
  queueMockOrderFault,
  queueMockRefundFault,
  resetMockState,
  reviewMockRefund,
  setMockBalance,
  toggleMockOrderGone,
  updateMockProduct,
} from "@/lib/api";
import {
  formatDateTime,
  formatMillions,
  formatUsd,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { MockStateSnapshot } from "@/lib/types";

const ORDER_FAULT_PRESETS = [
  {
    code: "fail_after_debit_500",
    label: "500 sau khi trừ tiền",
    hint: "Ví đã trừ -> test đối soát payment-status = paid",
  },
  {
    code: "fail_before_debit_500",
    label: "500 chưa trừ tiền",
    hint: "Test 404 ORDER_NOT_FOUND -> retry cùng UUID",
  },
  {
    code: "price_changed",
    label: "409 PRICE_CHANGED",
    hint: "Dừng mua, gắn cờ cần Admin xử lý",
  },
  {
    code: "out_of_stock",
    label: "409 OUT_OF_STOCK",
    hint: "Hết tồn kho phía nhà cung cấp",
  },
  {
    code: "product_unavailable",
    label: "409 PRODUCT_UNAVAILABLE",
    hint: "Gói tạm ngừng mở bán",
  },
  {
    code: "insufficient_balance",
    label: "402 INSUFFICIENT_BALANCE",
    hint: "Ví USD đại lý không đủ",
  },
  {
    code: "order_conflict",
    label: "409 ORDER_CONFLICT",
    hint: "Cần đối soát thủ công đơn cũ",
  },
  {
    code: "rate_limit_429",
    label: "429 Retry-After (2s)",
    hint: "Chờ đúng Retry-After rồi xử lý",
  },
] as const;

const REFUND_FAULT_PRESETS = [
  {
    code: "refund_changed",
    label: "409 REFUND_CHANGED",
    hint: "Báo giá đổi -> yêu cầu cập nhật & xác nhận lại",
  },
  {
    code: "refund_unavailable",
    label: "409 REFUND_UNAVAILABLE",
    hint: "Khóa không còn đủ điều kiện hoàn",
  },
  {
    code: "refund_conflict",
    label: "409 REFUND_CONFLICT",
    hint: "Trùng yêu cầu hoàn gốc -> đối soát",
  },
  {
    code: "refund_disabled",
    label: "403 REFUND_DISABLED",
    hint: "Dừng hoàn do tài khoản tắt hoàn tiền",
  },
  {
    code: "fail_after_record_500",
    label: "500 sau ghi nhận hoàn",
    hint: "Test đối soát hoàn tiền với cùng request_id",
  },
] as const;

export default function AdminSandboxPage() {
  const { health, refreshAdminBalance } = useApp();
  const [state, setState] = useState<MockStateSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [balanceInput, setBalanceInput] = useState("");
  const [copiedCmd, setCopiedCmd] = useState(false);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const snap = await getMockState();
      setState(snap);
      setBalanceInput(String(snap.balance_usd));
    } catch (err) {
      setError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải trạng thái Mock API."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) await loadState();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadState]);

  async function runAction(key: string, fn: () => Promise<MockStateSnapshot>, okMsg: string) {
    setBusy(key);
    try {
      const next = await fn();
      setState(next);
      setBalanceInput(String(next.balance_usd));
      await refreshAdminBalance();
      toast.success(okMsg);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Thao tác giả lập thất bại.";
      toast.error(msg);
    } finally {
      setBusy(null);
    }
  }

  async function handleBalanceSubmit(e: React.FormEvent) {
    e.preventDefault();
    const val = Number.parseFloat(balanceInput);
    if (!Number.isFinite(val) || val < 0) {
      toast.error("Nhập số dư USD hợp lệ (>= 0).");
      return;
    }
    await runAction(
      "balance",
      () => setMockBalance(val),
      `Đã đặt số dư ví mock thành ${formatUsd(val, 2)}`
    );
  }

  async function handleReview(refundId: string, action: "approve" | "reject") {
    setBusy(`review-${refundId}`);
    try {
      const res = await reviewMockRefund(refundId, action);
      setState(res.state);
      setBalanceInput(String(res.state.balance_usd));
      await refreshAdminBalance();
      toast.success(
        action === "approve"
          ? "Đã duyệt khoản hoàn review và cộng ví resell_refund"
          : "Đã từ chối khoản hoàn review"
      );
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể cập nhật khoản hoàn.";
      toast.error(msg);
    } finally {
      setBusy(null);
    }
  }

  async function handleCopyStandaloneCmd() {
    const cmd = "cd backend && cargo run --bin mock-resell-server";
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      toast.success("Đã sao chép lệnh chạy Mock Server độc lập");
      window.setTimeout(() => setCopiedCmd(false), 1600);
    } catch {
      toast.error("Không thể sao chép lệnh.");
    }
  }

  if (health && !health.mock_mode) {
    return (
      <Card className="rounded-xl border border-border bg-card p-8 text-center space-y-3 ring-0">
        <FlaskConical
          className="mx-auto size-7 text-muted-foreground"
          strokeWidth={1.5}
        />
        <p className="text-base font-medium text-foreground">
          Phòng test Mock đang tắt ở chế độ Production
        </p>
        <p className="text-sm text-muted-foreground">
          Chỉ bật khi máy chủ chạy với biến môi trường RESELL_MOCK_MODE=true.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Status & Quick Links */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <StatusIndicator label="Mock InfinityAPI đang hoạt động" tone="positive" />
            {state && (
              <code className="rounded border border-border bg-secondary/60 px-2 py-0.5 font-mono text-xs text-foreground break-all">
                {state.mock_base_url}
              </code>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Mọi lệnh mua khóa, báo giá, đối soát và hoàn tiền đều chạy qua máy chủ giả lập nội bộ — không trừ tiền thật.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5"
            disabled={loading || busy !== null}
            onClick={() => void loadState()}
          >
            <RefreshCw className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
            <span>Làm mới</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 text-destructive hover:text-destructive"
            disabled={busy !== null}
            onClick={() =>
              void runAction("reset", resetMockState, "Đã khôi phục toàn bộ dữ liệu Mock API")
            }
          >
            <RotateCcw className="size-3.5" strokeWidth={1.5} />
            <span>Khôi phục dữ liệu mẫu</span>
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" strokeWidth={1.5} />
          <AlertTitle>Không tải được trạng thái Mock</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading || !state ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Card key={i} className="p-5 space-y-2 rounded-xl border border-border ring-0">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-7 w-24" />
            </Card>
          ))}
        </div>
      ) : (
        <>
          {/* 4 Live Telemetry Counters */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="rounded-xl border border-border bg-card p-5 ring-0">
              <p className="text-xs text-muted-foreground">Số dư ví CTV giả lập</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-foreground">
                {formatUsd(state.balance_usd, 2)}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                {formatVnd(state.balance_vnd)} · Tỷ giá {formatVnd(state.rate_vnd)}/USD
              </p>
            </Card>

            <Card className="rounded-xl border border-border bg-card p-5 ring-0">
              <p className="text-xs text-muted-foreground">Lượt gọi POST /orders</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-foreground">
                {state.post_orders_count}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Hàng đợi lỗi đơn:{" "}
                <span className="font-mono text-foreground">
                  {state.queued_order_faults.length}
                </span>
              </p>
            </Card>

            <Card className="rounded-xl border border-border bg-card p-5 ring-0">
              <p className="text-xs text-muted-foreground">Lượt gọi POST /refunds</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-foreground">
                {state.post_refunds_count}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Hàng đợi lỗi hoàn:{" "}
                <span className="font-mono text-foreground">
                  {state.queued_refund_faults.length}
                </span>
              </p>
            </Card>

            <Card className="rounded-xl border border-border bg-card p-5 ring-0">
              <p className="text-xs text-muted-foreground">Hoàn tiền chờ duyệt (review)</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-warning">
                {state.pending_refunds.length}
              </p>
              <div className="mt-1 flex items-center gap-3 text-xs">
                <Link
                  href="/shop"
                  className="inline-flex items-center gap-1 text-primary hover:underline underline-offset-4"
                >
                  <span>Mở trang mua</span>
                  <ArrowRight className="size-3" strokeWidth={1.5} />
                </Link>
                <Link
                  href="/admin/keys"
                  className="inline-flex items-center gap-1 text-primary hover:underline underline-offset-4"
                >
                  <span>Mở quản lý khóa</span>
                  <ArrowRight className="size-3" strokeWidth={1.5} />
                </Link>
              </div>
            </Card>
          </div>

          {/* Fault Injection Controls (2 Columns) */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {/* Order Fault Queue */}
            <Card className="rounded-xl border border-border bg-card py-0 ring-0">
              <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-border p-5">
                <div>
                  <CardTitle className="text-sm font-medium">
                    Bơm lỗi cho lần POST /orders tiếp theo
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Chọn 1 kịch bản lỗi, sau đó sang trang Mua gói khóa và bấm giả lập thanh toán để quan sát phản ứng thực tế.
                  </CardDescription>
                </div>
                {state.queued_order_faults.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 gap-1 text-xs text-muted-foreground"
                    disabled={busy !== null}
                    onClick={() =>
                      void runAction(
                        "clear-ord",
                        () => queueMockOrderFault("clear"),
                        "Đã xóa hàng đợi lỗi đơn hàng"
                      )
                    }
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.5} />
                    <span>Xóa hàng đợi</span>
                  </Button>
                )}
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                {state.queued_order_faults.length > 0 && (
                  <div className="rounded-lg border border-warning/35 bg-warning/10 p-3 space-y-1.5">
                    <p className="text-xs font-medium text-foreground">
                      Đang chờ kích hoạt ({state.queued_order_faults.length}):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {state.queued_order_faults.map((f, idx) => (
                        <span
                          key={`${f}-${idx}`}
                          className="rounded border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground"
                        >
                          #{idx + 1} {f}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {ORDER_FAULT_PRESETS.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      disabled={busy !== null}
                      onClick={() =>
                        void runAction(
                          `ord-${item.code}`,
                          () => queueMockOrderFault(item.code),
                          `Đã bơm lỗi đơn tiếp theo: ${item.label}`
                        )
                      }
                      className="rounded-lg border border-border bg-secondary/25 p-3 text-left transition-colors hover:bg-secondary/60 disabled:opacity-50"
                    >
                      <p className="font-mono text-xs font-medium text-foreground">
                        {item.label}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {item.hint}
                      </p>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Refund Fault Queue */}
            <Card className="rounded-xl border border-border bg-card py-0 ring-0">
              <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-border p-5">
                <div>
                  <CardTitle className="text-sm font-medium">
                    Bơm lỗi cho lần POST /refunds tiếp theo
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Bơm kịch bản lỗi hoàn tiền rồi vào mục Quản lý khóa gửi yêu cầu hoàn để kiểm thử quy trình xử lý lỗi.
                  </CardDescription>
                </div>
                {state.queued_refund_faults.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 gap-1 text-xs text-muted-foreground"
                    disabled={busy !== null}
                    onClick={() =>
                      void runAction(
                        "clear-ref",
                        () => queueMockRefundFault("clear"),
                        "Đã xóa hàng đợi lỗi hoàn tiền"
                      )
                    }
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.5} />
                    <span>Xóa hàng đợi</span>
                  </Button>
                )}
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                {state.queued_refund_faults.length > 0 && (
                  <div className="rounded-lg border border-warning/35 bg-warning/10 p-3 space-y-1.5">
                    <p className="text-xs font-medium text-foreground">
                      Đang chờ kích hoạt ({state.queued_refund_faults.length}):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {state.queued_refund_faults.map((f, idx) => (
                        <span
                          key={`${f}-${idx}`}
                          className="rounded border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground"
                        >
                          #{idx + 1} {f}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {REFUND_FAULT_PRESETS.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      disabled={busy !== null}
                      onClick={() =>
                        void runAction(
                          `ref-${item.code}`,
                          () => queueMockRefundFault(item.code),
                          `Đã bơm lỗi hoàn tiếp theo: ${item.label}`
                        )
                      }
                      className="rounded-lg border border-border bg-secondary/25 p-3 text-left transition-colors hover:bg-secondary/60 disabled:opacity-50"
                    >
                      <p className="font-mono text-xs font-medium text-foreground">
                        {item.label}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {item.hint}
                      </p>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Wallet Balance + Pending Review Refunds */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Adjust Mock Wallet Balance */}
            <Card className="rounded-xl border border-border bg-card py-0 ring-0 xl:col-span-5">
              <CardHeader className="border-b border-border p-5">
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <Wallet className="size-4 text-muted-foreground" strokeWidth={1.5} />
                  <span>Điều chỉnh số dư ví CTV giả lập</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  Đặt số dư thấp (ví dụ 0.50 USD) để test báo giá can_buy=false kèm shortfall_usd.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                <div className="flex flex-wrap gap-2">
                  {[
                    { label: "$0.50 (Thiếu tiền)", val: 0.5 },
                    { label: "$15.00", val: 15 },
                    { label: "$250.00", val: 250 },
                    { label: "$1,000.00", val: 1000 },
                  ].map((p) => (
                    <Button
                      key={p.val}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-9 font-mono text-xs tabular-nums"
                      disabled={busy !== null}
                      onClick={() =>
                        void runAction(
                          `bal-${p.val}`,
                          () => setMockBalance(p.val),
                          `Đã đặt ví giả lập thành ${formatUsd(p.val, 2)}`
                        )
                      }
                    >
                      {p.label}
                    </Button>
                  ))}
                </div>

                <form onSubmit={handleBalanceSubmit} className="flex items-center gap-2">
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={balanceInput}
                    onChange={(e) => setBalanceInput(e.target.value)}
                    aria-label="Số dư USD giả lập"
                    className="h-10 font-mono tabular-nums"
                  />
                  <Button
                    type="submit"
                    className="h-10 shrink-0 px-4"
                    disabled={busy !== null}
                  >
                    Đặt số dư USD
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Pending Review Refunds Resolution */}
            <Card className="rounded-xl border border-border bg-card py-0 ring-0 xl:col-span-7">
              <CardHeader className="border-b border-border p-5">
                <CardTitle className="text-sm font-medium">
                  Duyệt / Từ chối yêu cầu hoàn tiền chế độ review ({state.pending_refunds.length})
                </CardTitle>
                <CardDescription className="text-xs">
                  Giả lập hành động của quản trị viên InfinityAPI với các khoản hoàn đang ở trạng thái pending (ví dụ khóa key_id 9007199254740994).
                </CardDescription>
              </CardHeader>
              <CardContent className="p-5">
                {state.pending_refunds.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Chưa có yêu cầu hoàn tiền nào đang chờ duyệt. Hãy vào mục Quản lý khóa và gửi yêu cầu hoàn cho một khóa chế độ review.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {state.pending_refunds.map((ref) => (
                      <div
                        key={ref.id}
                        className="flex flex-col gap-3 rounded-lg border border-border bg-secondary/25 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-mono text-xs font-medium text-foreground">
                            {ref.masked_key} · key_id {String(ref.key_id)}
                          </p>
                          <p className="font-mono text-xs tabular-nums text-muted-foreground">
                            Hoàn {formatVnd(ref.amount_vnd)} ({formatUsd(ref.amount_usd, 6)})
                          </p>
                          <p className="text-xs text-muted-foreground truncate">
                            Lý do: {ref.reason}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            className="h-9 gap-1.5 text-xs"
                            disabled={busy !== null}
                            onClick={() => void handleReview(ref.id, "approve")}
                          >
                            <CheckCircle2 className="size-3.5" strokeWidth={1.5} />
                            <span>Duyệt hoàn</span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-9 gap-1.5 text-xs text-destructive hover:text-destructive"
                            disabled={busy !== null}
                            onClick={() => void handleReview(ref.id, "reject")}
                          >
                            <XCircle className="size-3.5" strokeWidth={1.5} />
                            <span>Từ chối</span>
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Mock Products Quick Mutator */}
          <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
            <CardHeader className="border-b border-border p-5">
              <CardTitle className="text-sm font-medium">
                Điều chỉnh giá nhập &amp; tồn kho phía nhà cung cấp giả lập
              </CardTitle>
              <CardDescription className="text-xs">
                Tăng giá nhập sau khi khách tạo đơn để kiểm thử lỗi PRICE_CHANGED thật, hoặc đặt tồn kho về 0 để kiểm thử OUT_OF_STOCK.
              </CardDescription>
            </CardHeader>
            <div className="md:hidden space-y-3 p-4">
              {state.products.map((p) => {
                const isAvailable = p.enabled && p.available && p.stock > 0;
                return (
                  <div
                    key={p.product_id}
                    className="rounded-lg border border-border bg-secondary/20 p-3.5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">
                          {p.name}
                        </p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground break-all">
                          {p.product_id} · {formatMillions(p.millions)} · {p.validity_days} ngày
                        </p>
                      </div>
                      <StatusIndicator
                        label={isAvailable ? "Khả dụng" : "Hết / Tắt"}
                        tone={isAvailable ? "positive" : "neutral"}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 border-t border-border pt-2.5 text-xs">
                      <div>
                        <p className="text-muted-foreground">Giá nhập</p>
                        <p className="mt-0.5 font-mono text-sm font-medium tabular-nums text-foreground">
                          {formatVnd(p.wholesale_vnd)}
                        </p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Tồn kho</p>
                        <p className="mt-0.5 font-mono text-sm font-medium tabular-nums text-foreground">
                          {p.stock}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 border-t border-border pt-2.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 flex-1 text-xs"
                        disabled={busy !== null}
                        onClick={() =>
                          void runAction(
                            `price-${p.product_id}`,
                            () =>
                              updateMockProduct({
                                product_id: p.product_id,
                                wholesale_vnd: p.wholesale_vnd + 10_000,
                              }),
                            `Đã tăng giá nhập ${p.name} thêm 10.000 ₫`
                          )
                        }
                      >
                        +10.000₫ giá nhập
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 flex-1 text-xs"
                        disabled={busy !== null}
                        onClick={() =>
                          void runAction(
                            `stock-${p.product_id}`,
                            () =>
                              updateMockProduct({
                                product_id: p.product_id,
                                stock: p.stock > 0 ? 0 : 30,
                                available: p.stock === 0,
                              }),
                            p.stock > 0
                              ? `Đã đặt hết tồn kho cho ${p.name}`
                              : `Đã khôi phục 30 khóa cho ${p.name}`
                          )
                        }
                      >
                        {p.stock > 0 ? "Đặt hết hàng" : "Khôi phục kho (30)"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block">
              <Table aria-label="Danh sách gói giả lập">
                <TableHeader>
                  <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                    <TableHead className="px-4">Gói khóa</TableHead>
                    <TableHead className="px-4 text-right">Giá nhập (VND)</TableHead>
                    <TableHead className="px-4 text-right">Tồn kho</TableHead>
                    <TableHead className="px-4">Trạng thái</TableHead>
                    <TableHead className="px-4 text-right">Thao tác thử nghiệm</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.products.map((p) => (
                    <TableRow key={p.product_id}>
                      <TableCell className="px-4">
                        <p className="text-sm font-medium text-foreground">{p.name}</p>
                        <p className="font-mono text-xs tabular-nums text-muted-foreground">
                          {p.product_id} · {formatMillions(p.millions)} · {p.validity_days} ngày
                        </p>
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-sm tabular-nums">
                        {formatVnd(p.wholesale_vnd)}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-sm tabular-nums">
                        {p.stock}
                      </TableCell>
                      <TableCell className="px-4">
                        <StatusIndicator
                          label={p.enabled && p.available && p.stock > 0 ? "Khả dụng" : "Hết / Tắt"}
                          tone={p.enabled && p.available && p.stock > 0 ? "positive" : "neutral"}
                        />
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs"
                            disabled={busy !== null}
                            onClick={() =>
                              void runAction(
                                `price-${p.product_id}`,
                                () =>
                                  updateMockProduct({
                                    product_id: p.product_id,
                                    wholesale_vnd: p.wholesale_vnd + 10_000,
                                  }),
                                `Đã tăng giá nhập ${p.name} thêm 10.000 ₫`
                              )
                            }
                          >
                            +10.000₫ giá nhập
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs"
                            disabled={busy !== null}
                            onClick={() =>
                              void runAction(
                                `stock-${p.product_id}`,
                                () =>
                                  updateMockProduct({
                                    product_id: p.product_id,
                                    stock: p.stock > 0 ? 0 : 30,
                                    available: p.stock === 0,
                                  }),
                                p.stock > 0
                                  ? `Đã đặt hết tồn kho cho ${p.name}`
                                  : `Đã khôi phục 30 khóa cho ${p.name}`
                              )
                            }
                          >
                            {p.stock > 0 ? "Đặt hết hàng" : "Khôi phục kho (30)"}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>

          {/* Mock Supplier Orders HTTP 410 Toggle + Standalone Binary Tip */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0 xl:col-span-7">
              <CardHeader className="border-b border-border p-5">
                <CardTitle className="text-sm font-medium">
                  Mô phỏng HTTP 410 Gone trên đơn nhà cung cấp
                </CardTitle>
                <CardDescription className="text-xs">
                  Đánh dấu HTTP 410 để kiểm thử dừng giao khóa tự động và xem khóa còn hiệu lực trong bảng CTV.
                </CardDescription>
              </CardHeader>
              <div className="md:hidden space-y-3 p-4">
                {state.recent_orders.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    Chưa có đơn hàng nhà cung cấp nào trong phiên giả lập.
                  </p>
                ) : (
                  state.recent_orders.map((o) => (
                    <div
                      key={o.id}
                      className="rounded-lg border border-border bg-secondary/20 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-medium text-foreground break-all">
                            {o.id}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                            {formatDateTime(o.created_at)}
                          </p>
                        </div>
                        <StatusIndicator
                          label={o.gone ? "HTTP 410 Gone" : o.payment_status}
                          tone={o.gone ? "destructive" : "positive"}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {formatMillions(o.millions)} · {o.validity_days}d × {o.quantity}
                        </span>
                        <Button
                          type="button"
                          variant={o.gone ? "secondary" : "outline"}
                          size="sm"
                          className="h-9 text-xs"
                          disabled={busy !== null}
                          onClick={() =>
                            void runAction(
                              `gone-${o.id}`,
                              () => toggleMockOrderGone(o.id, !o.gone),
                              o.gone
                                ? "Đã tắt HTTP 410 cho đơn"
                                : "Đã bật HTTP 410 Gone cho đơn"
                            )
                          }
                        >
                          {o.gone ? "Tắt 410" : "Bật 410 Gone"}
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="hidden md:block">
                <Table aria-label="Đơn nhà cung cấp giả lập">
                  <TableHeader>
                    <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                      <TableHead className="px-4">Mã đơn NCC</TableHead>
                      <TableHead className="px-4">Gói / SL</TableHead>
                      <TableHead className="px-4">Trạng thái</TableHead>
                      <TableHead className="px-4 text-right">HTTP 410</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {state.recent_orders.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell className="px-4">
                          <p className="font-mono text-xs text-foreground truncate max-w-[180px]" title={o.id}>
                            {o.id}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {formatDateTime(o.created_at)}
                          </p>
                        </TableCell>
                        <TableCell className="px-4 font-mono text-xs tabular-nums">
                          {formatMillions(o.millions)} · {o.validity_days}d × {o.quantity}
                        </TableCell>
                        <TableCell className="px-4">
                          <StatusIndicator
                            label={o.gone ? "HTTP 410 Gone" : o.payment_status}
                            tone={o.gone ? "destructive" : "positive"}
                          />
                        </TableCell>
                        <TableCell className="px-4 text-right">
                          <Button
                            type="button"
                            variant={o.gone ? "secondary" : "outline"}
                            size="sm"
                            className="h-8 text-xs"
                            disabled={busy !== null}
                            onClick={() =>
                              void runAction(
                                `gone-${o.id}`,
                                () => toggleMockOrderGone(o.id, !o.gone),
                                o.gone
                                  ? "Đã tắt HTTP 410 cho đơn"
                                  : "Đã bật HTTP 410 Gone cho đơn"
                              )
                            }
                          >
                            {o.gone ? "Tắt 410" : "Bật 410 Gone"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </Card>

            <Card className="rounded-xl border border-border bg-card py-0 ring-0 xl:col-span-5">
              <CardHeader className="border-b border-border p-5">
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <Terminal className="size-4 text-muted-foreground" strokeWidth={1.5} />
                  <span>Chạy Mock Server độc lập (cổng 9090)</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  Nếu muốn test chế độ Production (RESELL_MOCK_MODE=false) gọi qua HTTP thật tới một server giả lập tách biệt:
                </CardDescription>
              </CardHeader>
              <CardContent className="p-5 space-y-3 text-xs text-muted-foreground">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2.5">
                  <code className="min-w-0 font-mono text-foreground truncate">
                    cd backend &amp;&amp; cargo run --bin mock-resell-server
                  </code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label="Sao chép lệnh"
                    onClick={() => void handleCopyStandaloneCmd()}
                  >
                    {copiedCmd ? (
                      <Check className="size-3.5 text-positive" strokeWidth={1.5} />
                    ) : (
                      <Copy className="size-3.5" strokeWidth={1.5} />
                    )}
                  </Button>
                </div>

                <div className="space-y-1.5 overflow-x-auto rounded-lg border border-border bg-secondary/20 p-3 font-mono text-[11px] text-foreground break-all">
                  <p>RESELL_API_BASE_URL=http://127.0.0.1:9090/api/v1/resell-api</p>
                  <p>RESELL_TOKEN=mock_ctv_secret_token_123</p>
                  <p>RESELL_MOCK_MODE=false</p>
                </div>

                <p className="leading-5">
                  Server độc lập hỗ trợ đầy đủ 15 endpoint chuẩn của InfinityAPI Resell tại{" "}
                  <code className="font-mono text-foreground">/api/v1/resell-api/*</code> cùng API điều khiển lỗi tại{" "}
                  <code className="font-mono text-foreground">/_mock/*</code>.
                </p>

                <div className="pt-1">
                  <Link
                    href="/admin/orders"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "h-9 w-full justify-between text-xs"
                    )}
                  >
                    <span>Mở trang Đơn hàng &amp; Đối soát</span>
                    <ArrowRight className="size-3.5" strokeWidth={1.5} />
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
