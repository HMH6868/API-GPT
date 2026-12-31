"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  StatusIndicator,
  getKeyStatusMeta,
  getRefundModeMeta,
} from "@/components/status-badge";
import { ApiError, getAdminKeyQuote, submitAdminRefund } from "@/lib/api";
import {
  formatTokens,
  formatUsd,
  formatVnd,
  translateErrorReason,
  validateRefundReason,
} from "@/lib/format";
import type { AdminRefundRecord, ResellKeyItem } from "@/lib/types";

interface RefundQuoteDialogProps {
  keyId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefundSubmitted: (record: AdminRefundRecord) => void;
}

export function RefundQuoteDialog({
  keyId,
  open,
  onOpenChange,
  onRefundSubmitted,
}: RefundQuoteDialogProps) {
  const [quote, setQuote] = useState<ResellKeyItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<{
    reasonCode: string;
    message: string;
  } | null>(null);

  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const fetchLatestQuote = useCallback(async (targetKeyId: string) => {
    setLoading(true);
    setFetchError(null);
    setSubmitError(null);
    setConfirmed(false);
    try {
      const data = await getAdminKeyQuote(String(targetKeyId));
      setQuote(data);
    } catch (err) {
      setQuote(null);
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải báo giá hoàn tiền cho khóa này.";
      setFetchError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !keyId) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await fetchLatestQuote(String(keyId));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, keyId, fetchLatestQuote]);

  const usagePct =
    quote && quote.token_limit > 0
      ? Math.min(100, Math.round((quote.tokens_used / quote.token_limit) * 100))
      : 0;

  const canRefund = Boolean(
    quote && quote.eligible && quote.mode !== "disabled"
  );

  const isQuoteChanged = submitError?.reasonCode === "REFUND_CHANGED";

  async function handleConfirmSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!quote || !canRefund) return;

    const reasonCheck = validateRefundReason(reason);
    if (!reasonCheck.valid) {
      setReasonError(reasonCheck.error);
      reasonRef.current?.focus();
      return;
    }

    if (!confirmed) {
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const record = await submitAdminRefund({
        key_id: String(quote.key_id),
        expected_tokens_used: quote.tokens_used,
        expected_refund_vnd: quote.refund_vnd,
        expected_mode: quote.mode,
        reason: reasonCheck.normalized,
        confirmed: true,
      });

      toast.success(
        record.status === "approved"
          ? "Đã thu hồi khóa và hoàn tiền thành công"
          : "Đã gửi yêu cầu hoàn tiền chờ duyệt"
      );
      onRefundSubmitted(record);
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError) {
        setSubmitError({
          reasonCode: err.reason,
          message: translateErrorReason(err.reason, err.message),
        });
        if (err.reason === "REFUND_CHANGED") {
          setConfirmed(false);
        }
      } else {
        setSubmitError({
          reasonCode: "UNKNOWN",
          message: "Không thể gửi yêu cầu hoàn tiền.",
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl p-6 max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-medium text-foreground">
            <RotateCcw className="size-4 text-primary" strokeWidth={1.5} />
            <span>Báo giá và xác nhận hoàn tiền khóa</span>
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Kiểm tra chính xác mức token đã dùng, chế độ hoàn tiền và xác nhận trước khi gửi yêu cầu lên InfinityAPI.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="space-y-4 py-3">
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : fetchError ? (
          <Alert variant="destructive" className="my-2">
            <AlertCircle className="size-4" strokeWidth={1.5} />
            <AlertTitle>Không lấy được báo giá hoàn tiền</AlertTitle>
            <AlertDescription>{fetchError}</AlertDescription>
          </Alert>
        ) : quote ? (
          <form onSubmit={handleConfirmSubmit} className="space-y-4 pt-1">
            {/* Key Identity & Usage Card */}
            <div className="rounded-xl border border-border bg-secondary/35 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-sm font-medium text-foreground">
                    {quote.masked_key}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                    key_id: {String(quote.key_id)} · order: {String(quote.order_id)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusIndicator
                    label={getKeyStatusMeta(quote.status).label}
                    tone={getKeyStatusMeta(quote.status).tone}
                  />
                  <StatusIndicator
                    label={getRefundModeMeta(quote.mode).label}
                    tone={getRefundModeMeta(quote.mode).tone}
                  />
                </div>
              </div>

              <div className="space-y-1.5 border-t border-border pt-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Mức sử dụng token</span>
                  <span className="font-mono tabular-nums text-foreground">
                    {formatTokens(quote.tokens_used)} / {formatTokens(quote.token_limit)}{" "}
                    ({usagePct}%)
                  </span>
                </div>
                <Progress value={usagePct} className="gap-0" />
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
                <div>
                  <p className="text-xs text-muted-foreground">Số tiền hoàn dự kiến (VND)</p>
                  <p className="mt-0.5 font-mono text-lg font-medium tabular-nums text-primary">
                    {formatVnd(quote.refund_vnd)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Quy đổi ví CTV (USD)</p>
                  <p className="mt-0.5 font-mono text-lg font-medium tabular-nums text-foreground">
                    {formatUsd(quote.refund_usd, 4)}
                  </p>
                </div>
              </div>
            </div>

            {/* Warnings: modified / redeem top-up / pending / ineligible */}
            {quote.modified && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" strokeWidth={1.5} />
                <AlertTitle>Khóa đã bị chỉnh sửa cấu hình</AlertTitle>
                <AlertDescription>
                  Nhà cung cấp đánh dấu khóa này đã thay đổi thuộc tính (`modified: true`) và có thể bị chặn hoàn tiền tự động.
                </AlertDescription>
              </Alert>
            )}

            {quote.redeem_topup_tokens > 0 && (
              <Alert>
                <AlertTriangle className="size-4 text-warning" strokeWidth={1.5} />
                <AlertTitle>Khóa có phần token nạp thêm từ Redeem</AlertTitle>
                <AlertDescription>
                  Phần nạp thêm{" "}
                  <span className="font-mono tabular-nums text-foreground">
                    {formatTokens(quote.redeem_topup_tokens)} token
                  </span>{" "}
                  từ mã Redeem không nằm trong phần hoàn tiền đại lý.
                </AlertDescription>
              </Alert>
            )}

            {quote.pending_id && (
              <Alert>
                <AlertCircle className="size-4 text-warning" strokeWidth={1.5} />
                <AlertTitle>Đang có yêu cầu hoàn tiền chờ xử lý</AlertTitle>
                <AlertDescription>
                  Mã yêu cầu đang chờ:{" "}
                  <span className="font-mono text-foreground">
                    {quote.pending_id}
                  </span>
                </AlertDescription>
              </Alert>
            )}

            {!canRefund && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" strokeWidth={1.5} />
                <AlertTitle>
                  {quote.mode === "disabled"
                    ? "Hoàn tiền đang bị tắt bởi nhà cung cấp"
                    : "Khóa không đủ điều kiện hoàn tiền"}
                </AlertTitle>
                <AlertDescription>
                  {quote.block_reason ||
                    "Nhà cung cấp không cho phép tạo yêu cầu hoàn tiền đối với khóa này ở trạng thái hiện tại."}
                </AlertDescription>
              </Alert>
            )}

            {/* 409 REFUND_CHANGED & other submit errors */}
            {submitError && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" strokeWidth={1.5} />
                <AlertTitle>
                  {isQuoteChanged
                    ? "Báo giá hoàn tiền vừa thay đổi (409 REFUND_CHANGED)"
                    : `Không thể thực hiện hoàn tiền (${submitError.reasonCode})`}
                </AlertTitle>
                <AlertDescription className="space-y-3">
                  <p>{submitError.message}</p>
                  {isQuoteChanged && keyId && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-9 gap-1.5 bg-card text-foreground"
                      onClick={() => void fetchLatestQuote(String(keyId))}
                    >
                      <RefreshCw className="size-3.5" strokeWidth={1.5} />
                      <span>Cập nhật báo giá mới</span>
                    </Button>
                  )}
                </AlertDescription>
              </Alert>
            )}

            {/* Reason & Explicit Confirmation (only when eligible & not disabled) */}
            {canRefund && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="refund-reason">
                      Lý do hoàn tiền <span aria-hidden="true">*</span>
                    </Label>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {Array.from(reason.trim()).length}/300
                    </span>
                  </div>
                  <p id="refund-reason-hint" className="text-xs text-muted-foreground">
                    Nhập từ 1 đến 300 ký tự. Không dán khóa API đầy đủ vào nội dung lý do.
                  </p>
                  <Textarea
                    ref={reasonRef}
                    id="refund-reason"
                    name="reason"
                    required
                    maxLength={300}
                    rows={3}
                    value={reason}
                    placeholder="Ví dụ: Khách hàng đổi sang gói 90 ngày, chưa sử dụng hết hạn mức."
                    aria-invalid={Boolean(reasonError)}
                    aria-describedby={
                      reasonError
                        ? "refund-reason-hint refund-reason-error"
                        : "refund-reason-hint"
                    }
                    onChange={(e) => {
                      setReason(e.target.value);
                      if (reasonError) {
                        const nextCheck = validateRefundReason(e.target.value);
                        if (nextCheck.valid) setReasonError(null);
                      }
                    }}
                    onBlur={() => {
                      if (reason) {
                        setReasonError(validateRefundReason(reason).error);
                      }
                    }}
                  />
                  {reasonError && (
                    <p
                      id="refund-reason-error"
                      role="alert"
                      className="text-xs text-destructive"
                    >
                      {reasonError}
                    </p>
                  )}
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                  <Checkbox
                    id="refund-confirm-checkbox"
                    checked={confirmed}
                    onCheckedChange={(checked) => setConfirmed(Boolean(checked))}
                    disabled={submitting || isQuoteChanged}
                    className="mt-0.5"
                  />
                  <Label
                    htmlFor="refund-confirm-checkbox"
                    className="text-sm leading-5 font-normal text-foreground cursor-pointer"
                  >
                    {quote.mode === "auto"
                      ? `Tôi xác nhận thu hồi ngay khóa ${quote.masked_key} (key_id ${quote.key_id}) và nhận hoàn ${formatVnd(quote.refund_vnd)} (${formatUsd(quote.refund_usd, 4)}). Thao tác không thể đảo ngược.`
                      : `Tôi xác nhận gửi yêu cầu duyệt hoàn tiền cho khóa ${quote.masked_key} (key_id ${quote.key_id}) với mức dự kiến ${formatVnd(quote.refund_vnd)} (${formatUsd(quote.refund_usd, 4)}).`}
                  </Label>
                </div>
              </>
            )}

            <DialogFooter className="mx-0 mb-0 border-t border-border bg-transparent px-0 pt-4 pb-0 sm:justify-between">
              <Button
                ref={cancelBtnRef}
                type="button"
                variant="outline"
                autoFocus
                className="h-10"
                disabled={submitting}
                onClick={() => onOpenChange(false)}
              >
                Hủy bỏ
              </Button>

              <div className="flex items-center gap-2">
                {keyId && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-10 gap-1.5 text-muted-foreground"
                    disabled={loading || submitting}
                    onClick={() => void fetchLatestQuote(String(keyId))}
                  >
                    <RefreshCw className="size-3.5" strokeWidth={1.5} />
                    <span>Tải lại giá</span>
                  </Button>
                )}

                {canRefund && (
                  <Button
                    type="submit"
                    variant={quote.mode === "auto" ? "destructive" : "default"}
                    className="h-10"
                    disabled={
                      submitting ||
                      !confirmed ||
                      isQuoteChanged ||
                      reason.trim().length === 0
                    }
                  >
                    {submitting
                      ? "Đang gửi yêu cầu..."
                      : quote.mode === "auto"
                      ? "Xác nhận thu hồi và hoàn tiền"
                      : "Xác nhận gửi yêu cầu duyệt"}
                  </Button>
                )}
              </div>
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
