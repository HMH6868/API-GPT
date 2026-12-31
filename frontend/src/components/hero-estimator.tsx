"use client";

import React, { useMemo, useState } from "react";
import { ArrowRight, KeyRound, Minus, Plus } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  clampQuantity,
  effectiveMaxQuantity,
  formatMillions,
  formatVnd,
} from "@/lib/format";
import type { CustomerProduct } from "@/lib/types";

interface HeroEstimatorProps {
  products: CustomerProduct[];
  loading: boolean;
  gptBaseUrl: string;
  onRequestQuote: (product: CustomerProduct, quantity: number) => void;
}

export function HeroEstimator({
  products,
  loading,
  gptBaseUrl,
  onRequestQuote,
}: HeroEstimatorProps) {
  const purchasableProducts = useMemo(
    () => products.filter((p) => p.enabled && p.available && p.stock > 0),
    [products]
  );

  const [selectedId, setSelectedId] = useState<string>("");
  const [quantity, setQuantity] = useState<number>(1);

  const activeProduct = useMemo(() => {
    const list = purchasableProducts.length > 0 ? purchasableProducts : products;
    if (list.length === 0) return null;
    return (
      list.find((p) => (p.product_id || p.id) === selectedId) ?? list[0]
    );
  }, [purchasableProducts, products, selectedId]);

  const maxQty = activeProduct
    ? effectiveMaxQuantity(activeProduct.max_quantity)
    : 1;
  const safeQty = clampQuantity(quantity, maxQty);
  const totalVnd = activeProduct ? activeProduct.retail_vnd * safeQty : 0;
  const totalMillions = activeProduct ? activeProduct.millions * safeQty : 0;
  const pricePerMillion =
    activeProduct && activeProduct.millions > 0
      ? Math.round(activeProduct.retail_vnd / activeProduct.millions)
      : 0;
  const isAvailable = Boolean(
    activeProduct &&
      activeProduct.enabled &&
      activeProduct.available &&
      activeProduct.stock > 0
  );

  return (
    <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2">
          <KeyRound className="size-4 text-primary" strokeWidth={1.5} />
          <h2 className="text-sm font-medium text-foreground">
            Bảng tính hạn mức và báo giá
          </h2>
        </div>
        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn(
              "size-2 rounded-full",
              isAvailable ? "bg-positive" : "bg-muted-foreground/50"
            )}
          />
          <span className="font-mono">
            {isAvailable ? "Sẵn sàng cấp khóa" : "Đang cập nhật kho"}
          </span>
        </span>
      </div>

      {loading ? (
        <div className="mt-5 space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
          </div>
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-11 rounded-lg" />
        </div>
      ) : !activeProduct ? (
        <div className="py-10 text-center text-sm text-muted-foreground">
          Chưa có gói khóa nào được mở bán từ hệ thống cung cấp.
        </div>
      ) : (
        <div className="mt-5 space-y-5">
          <div>
            <p className="mb-2 text-xs text-muted-foreground">
              Chọn gói hạn mức
            </p>
            <div
              role="radiogroup"
              aria-label="Chọn gói khóa để ước tính"
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              {products.slice(0, 4).map((item) => {
                const id = item.product_id || item.id;
                const selected = id === (activeProduct.product_id || activeProduct.id);
                const disabled = !item.enabled || !item.available || item.stock <= 0;

                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    onClick={() => {
                      setSelectedId(id);
                      setQuantity((prev) =>
                        clampQuantity(prev, item.max_quantity)
                      );
                    }}
                    className={cn(
                      "flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-[color,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "border-brand bg-accent/60 dark:bg-secondary"
                        : "border-border bg-background/60 hover:bg-secondary/50",
                      disabled && "opacity-45 cursor-not-allowed"
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground truncate">
                        {item.name}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground shrink-0">
                        {item.validity_days}d
                      </span>
                    </div>
                    <div className="flex w-full items-center justify-between gap-2 font-mono text-xs tabular-nums">
                      <span className="text-muted-foreground">
                        {formatMillions(item.millions)}
                      </span>
                      <span
                        className={cn(
                          selected ? "text-primary font-medium" : "text-foreground"
                        )}
                      >
                        {formatVnd(item.retail_vnd)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* API Key Ledger Card — Visual Moment */}
          <div className="rounded-xl border border-border bg-secondary/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs text-muted-foreground">Điểm cuối tương thích OpenAI</p>
                <p className="font-mono text-xs text-foreground break-all">
                  {gptBaseUrl}
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 font-mono text-xs text-muted-foreground">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-brand" />
                <span>sk-inf-••••-••••</span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3 border-t border-border pt-4">
              <div>
                <p className="text-xs text-muted-foreground">Tổng hạn mức</p>
                <p className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                  {totalMillions}M token
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Đơn giá / 1M</p>
                <p className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                  {formatVnd(pricePerMillion)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Thời hạn gói</p>
                <p className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                  {activeProduct.validity_days} ngày
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground">Số lượng</span>
              <div className="inline-flex items-center rounded-lg border border-border bg-background">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-9 rounded-r-none"
                  aria-label="Giảm số lượng ước tính"
                  disabled={safeQty <= 1}
                  onClick={() => setQuantity(Math.max(1, safeQty - 1))}
                >
                  <Minus className="size-3.5" strokeWidth={1.5} />
                </Button>
                <span className="min-w-10 text-center font-mono text-sm tabular-nums text-foreground">
                  {safeQty}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-9 rounded-l-none"
                  aria-label="Tăng số lượng ước tính"
                  disabled={safeQty >= maxQty}
                  onClick={() => setQuantity(Math.min(maxQty, safeQty + 1))}
                >
                  <Plus className="size-3.5" strokeWidth={1.5} />
                </Button>
              </div>
            </div>

            <div className="text-right">
              <p className="text-xs text-muted-foreground">Ước tính thanh toán</p>
              <p className="font-mono text-2xl font-medium tabular-nums tracking-tight text-foreground">
                {formatVnd(totalVnd)}
              </p>
            </div>
          </div>

          <Button
            type="button"
            className="h-11 w-full gap-2 text-sm"
            disabled={!isAvailable}
            onClick={() => onRequestQuote(activeProduct, safeQty)}
          >
            <span>Kiểm tra báo giá trực tiếp</span>
            <ArrowRight className="size-4" strokeWidth={1.5} />
          </Button>
        </div>
      )}
    </div>
  );
}
