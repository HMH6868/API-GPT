"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Minus, Plus, RefreshCw, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { useApp } from "@/components/providers";
import { addCartItem, ApiError, quoteProduct } from "@/lib/api";
import {
  clampQuantity,
  effectiveMaxQuantity,
  formatMillions,
  formatUsd,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { CustomerProduct, ShopQuoteResponse } from "@/lib/types";

interface QuoteDialogProps {
  product: CustomerProduct | null;
  initialQuantity: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function QuoteDialog({
  product,
  initialQuantity,
  open,
  onOpenChange,
}: QuoteDialogProps) {
  const router = useRouter();
  const { user, setCart, setCartOpen } = useApp();
  const maxQty = product ? effectiveMaxQuantity(product.max_quantity) : 1;
  const [quantity, setQuantity] = useState(() =>
    product ? clampQuantity(initialQuantity, product.max_quantity) : 1
  );
  const [quote, setQuote] = useState<ShopQuoteResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(open && product));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const fetchQuote = useCallback(async (productId: string, qty: number) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await quoteProduct(productId, qty);
      setQuote(res);
    } catch (err) {
      setQuote(null);
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể lấy báo giá trực tiếp.";
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !product) return;
    let cancelled = false;
    const pid = product.product_id || product.id;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await quoteProduct(pid, quantity);
        if (!cancelled) setQuote(res);
      } catch (err) {
        if (!cancelled) {
          setQuote(null);
          const msg =
            err instanceof ApiError
              ? translateErrorReason(err.reason, err.message)
              : "Không thể lấy báo giá trực tiếp.";
          setErrorMsg(msg);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, product, quantity]);

  if (!product) return null;

  const productId = product.product_id || product.id;
  const canProceed =
    !loading &&
    !errorMsg &&
    quote?.can_buy === true &&
    product.enabled &&
    product.available &&
    product.stock > 0;

  async function handleAddToCart() {
    if (!user) {
      onOpenChange(false);
      router.push(`/auth?next=${encodeURIComponent("/")}`);
      return;
    }
    setAdding(true);
    try {
      const updated = await addCartItem(productId, quantity);
      setCart(updated);
      onOpenChange(false);
      setCartOpen(true);
      toast.success("Đã thêm gói khóa vào giỏ hàng");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể thêm vào giỏ hàng.";
      toast.error(msg);
    } finally {
      setAdding(false);
    }
  }

  function handleBuyNow() {
    onOpenChange(false);
    const target = `/checkout?product_id=${encodeURIComponent(
      productId
    )}&quantity=${quantity}`;
    if (!user) {
      router.push(`/auth?next=${encodeURIComponent(target)}`);
      return;
    }
    router.push(target);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-medium text-foreground">
            Báo giá trực tiếp — {product.name}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Kiểm tra tồn kho và tổng thanh toán theo thời điểm hiện tại. Báo giá không giữ hàng.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-2">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-secondary/40 p-4">
            <div>
              <p className="text-sm font-medium text-foreground">
                Số lượng khóa cần mua
              </p>
              <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                Tối đa {maxQty} khóa mỗi đơn · Tồn kho {product.stock}
              </p>
            </div>

            <div className="inline-flex items-center rounded-lg border border-border bg-card">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-9 rounded-r-none"
                aria-label="Giảm số lượng"
                disabled={quantity <= 1 || loading}
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              >
                <Minus className="size-4" strokeWidth={1.5} />
              </Button>
              <input
                type="text"
                inputMode="numeric"
                aria-label="Số lượng khóa"
                value={quantity}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, "");
                  if (!digits) return;
                  setQuantity(clampQuantity(Number.parseInt(digits, 10), maxQty));
                }}
                className="h-9 w-12 bg-transparent text-center font-mono text-sm tabular-nums text-foreground focus:outline-none"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-9 rounded-l-none"
                aria-label="Tăng số lượng"
                disabled={quantity >= maxQty || loading}
                onClick={() => setQuantity((q) => Math.min(maxQty, q + 1))}
              >
                <Plus className="size-4" strokeWidth={1.5} />
              </Button>
            </div>
          </div>

          {loading ? (
            <div className="space-y-3 rounded-xl border border-border bg-card p-4">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-4 w-56" />
            </div>
          ) : errorMsg ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không lấy được báo giá</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          ) : quote ? (
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-sm font-medium">
                  {quote.can_buy ? (
                    <>
                      <CheckCircle2 className="size-4 text-positive" strokeWidth={1.5} />
                      <span className="text-foreground">Khả dụng để đặt mua</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="size-4 text-destructive" strokeWidth={1.5} />
                      <span className="text-destructive">Chưa thể đặt mua ngay</span>
                    </>
                  )}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1.5 text-xs text-muted-foreground"
                  onClick={() => void fetchQuote(productId, quantity)}
                >
                  <RefreshCw className="size-3.5" strokeWidth={1.5} />
                  <span>Cập nhật</span>
                </Button>
              </div>

              {!quote.can_buy && quote.reason && (
                <p className="rounded-lg border border-destructive/25 bg-destructive/8 px-3 py-2 text-xs text-destructive">
                  {translateErrorReason(quote.reason)}
                </p>
              )}

              <dl className="grid grid-cols-2 gap-y-2 border-t border-border pt-3 text-sm">
                <dt className="text-muted-foreground">Hạn mức mỗi khóa</dt>
                <dd className="text-right font-mono tabular-nums text-foreground">
                  {formatMillions(quote.millions)}
                </dd>

                <dt className="text-muted-foreground">Thời hạn sử dụng</dt>
                <dd className="text-right font-mono tabular-nums text-foreground">
                  {quote.validity_days} ngày
                </dd>

                <dt className="text-muted-foreground">Đơn giá bán lẻ</dt>
                <dd className="text-right font-mono tabular-nums text-foreground">
                  {formatVnd(quote.unit_retail_vnd)}
                </dd>

                <dt className="font-medium text-foreground pt-1 border-t border-border">
                  Tổng thanh toán ({quote.quantity} khóa)
                </dt>
                <dd className="text-right font-mono text-base font-medium tabular-nums text-primary pt-1 border-t border-border">
                  {formatVnd(quote.total_retail_vnd)}
                </dd>
              </dl>

              {quote.admin_quote && (
                <div className="rounded-lg border border-border bg-secondary/50 px-3 py-2 text-xs text-muted-foreground">
                  <div className="flex items-center justify-between">
                    <span>Giá nhập CTV</span>
                    <span className="font-mono tabular-nums text-foreground">
                      {formatVnd(quote.admin_quote.wholesale_vnd)} / khóa ·{" "}
                      {formatUsd(quote.admin_quote.debit_usd, 4)}
                    </span>
                  </div>
                  {quote.admin_quote.shortfall_usd != null &&
                    quote.admin_quote.shortfall_usd > 0 && (
                      <p className="mt-1 text-destructive font-mono tabular-nums">
                        Thiếu số dư ví: {formatUsd(quote.admin_quote.shortfall_usd, 2)}
                      </p>
                    )}
                </div>
              )}
            </div>
          ) : null}

          <div className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground space-y-1">
            <p>
              Thời hạn gói khóa được tính từ lần gọi API thành công đầu tiên, không tính từ lúc mua.
            </p>
            <p>
              Báo giá chỉ có hiệu lực tham khảo tại thời điểm truy vấn và không giữ tồn kho.
            </p>
          </div>
        </div>

        <DialogFooter className="mx-0 mb-0 border-t border-border bg-transparent px-0 pt-4 pb-0 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            className="h-10"
            onClick={() => onOpenChange(false)}
          >
            Đóng
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              className="h-10 gap-2"
              disabled={!canProceed || adding}
              onClick={handleAddToCart}
            >
              <ShoppingBag className="size-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Thêm vào giỏ</span>
            </Button>
            <Button
              type="button"
              className="h-10"
              disabled={!canProceed || adding}
              onClick={handleBuyNow}
            >
              Mua ngay
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
