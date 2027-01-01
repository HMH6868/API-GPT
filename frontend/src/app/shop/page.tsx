"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "@/components/app-shell";
import { StatusIndicator } from "@/components/status-badge";
import { useApp } from "@/components/providers";
import { addCartItem, ApiError, getProducts, quoteProduct } from "@/lib/api";
import {
  clampQuantity,
  effectiveMaxQuantity,
  formatMillions,
  formatUsd,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { CustomerProduct, ShopQuoteResponse } from "@/lib/types";

const QUANTITY_PRESETS = [1, 2, 5, 10] as const;

function isProductPurchasable(product: CustomerProduct): boolean {
  const cap = effectiveMaxQuantity(product.max_quantity);
  return product.enabled && product.available && product.stock > 0 && cap >= 1;
}

function pickDefaultProductId(list: CustomerProduct[]): string | null {
  const purchasable = list.filter(isProductPurchasable);
  if (purchasable.length === 0) return null;
  const preferred =
    purchasable.find((p) => p.millions === 100 && p.validity_days === 30) ??
    purchasable[0];
  return preferred.product_id || preferred.id;
}

export default function ShopCatalogPage() {
  const router = useRouter();
  const { user, health, setCart, setCartOpen, openAuthDialog } = useApp();

  const [products, setProducts] = useState<CustomerProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [validityFilter, setValidityFilter] = useState<string>("all");
  const [availableOnly, setAvailableOnly] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState<number>(1);
  const [quote, setQuote] = useState<ShopQuoteResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [copiedBaseUrl, setCopiedBaseUrl] = useState(false);

  const gptBaseUrl = health?.gpt_base_url || "https://api.infinityapi.pro/v1";

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await getProducts();
      setProducts(list);
      setSelectedId((prev) => {
        if (
          prev &&
          list.some((p) => (p.product_id || p.id) === prev && isProductPurchasable(p))
        ) {
          return prev;
        }
        return pickDefaultProductId(list);
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể kết nối máy chủ danh mục sản phẩm.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await getProducts();
        if (!cancelled) {
          setProducts(list);
          setSelectedId(pickDefaultProductId(list));
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          const msg =
            err instanceof ApiError
              ? translateErrorReason(err.reason, err.message)
              : "Không thể kết nối máy chủ danh mục sản phẩm.";
          setError(msg);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const validityOptions = useMemo(() => {
    const set = new Set<number>();
    for (const p of products) {
      set.add(p.validity_days);
    }
    if (set.size === 0) {
      set.add(30);
      set.add(90);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (validityFilter !== "all" && p.validity_days !== Number(validityFilter)) {
        return false;
      }
      if (availableOnly && !isProductPurchasable(p)) {
        return false;
      }
      if (q) {
        const haystack =
          `${p.name} ${p.description} ${p.millions}m ${p.millions} triệu ${p.validity_days} ngày`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [products, validityFilter, availableOnly, searchQuery]);

  const selectedProduct = useMemo(() => {
    if (!selectedId) return null;
    return (
      products.find((p) => (p.product_id || p.id) === selectedId) ?? null
    );
  }, [products, selectedId]);

  const maxQty = selectedProduct
    ? effectiveMaxQuantity(selectedProduct.max_quantity)
    : 1;
  const clampedQty = clampQuantity(quantity, maxQty);
  const selectedProductId = selectedProduct
    ? selectedProduct.product_id || selectedProduct.id
    : null;

  const fetchQuote = useCallback(async (productId: string, qty: number) => {
    setQuoteLoading(true);
    setQuoteError(null);
    try {
      const res = await quoteProduct(productId, qty);
      setQuote(res);
    } catch (err) {
      setQuote(null);
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể lấy báo giá trực tiếp.";
      setQuoteError(msg);
    } finally {
      setQuoteLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedProductId || !selectedProduct || !isProductPurchasable(selectedProduct)) {
      return;
    }
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setQuoteLoading(true);
      setQuoteError(null);
      try {
        const res = await quoteProduct(selectedProductId, clampedQty);
        if (!cancelled) setQuote(res);
      } catch (err) {
        if (!cancelled) {
          setQuote(null);
          const msg =
            err instanceof ApiError
              ? translateErrorReason(err.reason, err.message)
              : "Không thể lấy báo giá trực tiếp.";
          setQuoteError(msg);
        }
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedProductId, selectedProduct, clampedQty]);

  function handleSelectProduct(product: CustomerProduct) {
    if (!isProductPurchasable(product)) return;
    const pid = product.product_id || product.id;
    const cap = effectiveMaxQuantity(product.max_quantity);
    setSelectedId(pid);
    setQuantity((prev) => clampQuantity(prev, cap));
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

  const canProceed =
    Boolean(selectedProduct) &&
    Boolean(selectedProduct && isProductPurchasable(selectedProduct)) &&
    !quoteLoading &&
    !quoteError &&
    quote?.can_buy === true;

  async function handleAddToCart() {
    if (!selectedProductId || !canProceed) return;
    if (!user) {
      openAuthDialog({ tab: "login" });
      return;
    }

    setAdding(true);
    try {
      const updated = await addCartItem(selectedProductId, clampedQty);
      setCart(updated);
      setCartOpen(true);
      toast.success(`Đã thêm ${clampedQty} khóa vào giỏ hàng`);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể thêm gói khóa vào giỏ hàng.";
      toast.error(msg);
    } finally {
      setAdding(false);
    }
  }

  function handleBuyNow() {
    if (!selectedProductId || !canProceed) return;
    const target = `/checkout?product_id=${encodeURIComponent(
      selectedProductId
    )}&quantity=${clampedQty}`;
    if (!user) {
      openAuthDialog({ tab: "login", nextPath: target });
      return;
    }
    router.push(target);
  }

  const effectiveUnitRetail =
    quote?.unit_retail_vnd ?? selectedProduct?.retail_vnd ?? 0;
  const effectiveTotalRetail =
    quote?.total_retail_vnd ?? effectiveUnitRetail * clampedQty;
  const perMillionVnd =
    selectedProduct && selectedProduct.millions > 0
      ? Math.round(effectiveUnitRetail / selectedProduct.millions)
      : 0;
  const totalMillions = (selectedProduct?.millions ?? 0) * clampedQty;

  return (
    <AppShell
      title="Mua gói khóa"
      subtitle="Chọn gói hạn mức token, kiểm tra báo giá trực tiếp và đặt mua ngay"
    >
      <div className="space-y-5 pb-4 lg:pb-0 animate-quiet-enter">
        {/* Compact Top Filter & Endpoint Toolbar */}
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                strokeWidth={1.5}
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm gói theo tên hoặc token"
                aria-label="Tìm gói khóa"
                className="h-9 pl-9 text-sm"
              />
            </div>

            <div
              role="group"
              aria-label="Lọc theo thời hạn gói"
              className="inline-flex h-9 items-center rounded-lg border border-border bg-secondary/40 p-1"
            >
              <button
                type="button"
                onClick={() => setValidityFilter("all")}
                className={cn(
                  "inline-flex h-full items-center rounded-md px-3 text-xs font-medium transition-colors duration-150",
                  validityFilter === "all"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Tất cả
              </button>
              {validityOptions.map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setValidityFilter(String(days))}
                  className={cn(
                    "inline-flex h-full items-center rounded-md px-3 text-xs font-medium tabular-nums transition-colors duration-150",
                    validityFilter === String(days)
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {days} ngày
                </button>
              ))}
            </div>

            <Button
              type="button"
              variant={availableOnly ? "secondary" : "outline"}
              size="sm"
              aria-pressed={availableOnly}
              className={cn(
                "h-9 gap-1.5 text-xs",
                availableOnly && "border-primary/40 text-foreground"
              )}
              onClick={() => setAvailableOnly((v) => !v)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  availableOnly ? "bg-positive" : "bg-muted-foreground/60"
                )}
              />
              <span>Chỉ gói còn hàng</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 text-xs"
              disabled={loading}
              onClick={() => void loadProducts()}
            >
              <RefreshCw
                className="size-3.5 text-muted-foreground"
                strokeWidth={1.5}
              />
              <span>Làm mới</span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 xl:border-t-0 xl:pt-0">
            <span className="text-xs text-muted-foreground">Base URL</span>
            <code className="rounded-md border border-border bg-secondary/60 px-2.5 py-1 font-mono text-xs text-foreground">
              {gptBaseUrl}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 px-2.5 text-xs"
              onClick={() => void handleCopyBaseUrl()}
            >
              {copiedBaseUrl ? (
                <>
                  <Check className="size-3.5 text-positive" strokeWidth={1.5} />
                  <span>Đã chép</span>
                </>
              ) : (
                <>
                  <Copy
                    className="size-3.5 text-muted-foreground"
                    strokeWidth={1.5}
                  />
                  <span>Sao chép</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" strokeWidth={1.5} />
            <AlertTitle>Không tải được danh mục gói khóa</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* Main 2-Column Package Workbench */}
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          {/* Left: Selectable Catalog Grid */}
          <section
            aria-label="Danh mục gói khóa GPT"
            className="lg:col-span-8 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                Hiển thị{" "}
                <span className="font-mono tabular-nums text-foreground">
                  {filteredProducts.length}
                </span>{" "}
                gói khóa
              </span>
              <span>Chọn một gói để cập nhật báo giá trực tiếp</span>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {[0, 1, 2, 3, 4, 5].map((idx) => (
                  <Card
                    key={idx}
                    className="rounded-xl border border-border p-5 space-y-4 ring-0"
                  >
                    <Skeleton className="h-5 w-40" />
                    <Skeleton className="h-8 w-28" />
                    <Skeleton className="h-14 w-full" />
                    <Skeleton className="h-5 w-32" />
                  </Card>
                ))}
              </div>
            ) : filteredProducts.length === 0 ? (
              <Card className="rounded-xl border border-border bg-card p-10 text-center space-y-2 ring-0">
                <p className="text-sm font-medium text-foreground">
                  Không tìm thấy gói khóa phù hợp
                </p>
                <p className="text-xs text-muted-foreground">
                  Thử xóa từ khóa tìm kiếm hoặc chọn mục Tất cả để xem toàn bộ gói.
                </p>
                <div className="pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    onClick={() => {
                      setSearchQuery("");
                      setValidityFilter("all");
                      setAvailableOnly(false);
                    }}
                  >
                    Đặt lại bộ lọc
                  </Button>
                </div>
              </Card>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {filteredProducts.map((product) => {
                  const pid = product.product_id || product.id;
                  const purchasable = isProductPurchasable(product);
                  const isSelected = pid === selectedId && purchasable;
                  const cap = effectiveMaxQuantity(product.max_quantity);
                  const unitPerM =
                    product.millions > 0
                      ? Math.round(product.retail_vnd / product.millions)
                      : 0;

                  return (
                    <button
                      key={pid}
                      type="button"
                      disabled={!purchasable}
                      aria-pressed={isSelected}
                      onClick={() => handleSelectProduct(product)}
                      className={cn(
                        "group flex flex-col justify-between rounded-xl border p-5 text-left transition-[border-color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isSelected
                          ? "border-primary bg-primary/[0.05] ring-1 ring-primary/35"
                          : purchasable
                          ? "border-border bg-card hover:border-primary/45 hover:bg-secondary/20 cursor-pointer"
                          : "border-border bg-card/60 opacity-60 cursor-not-allowed"
                      )}
                    >
                      <div className="w-full space-y-3.5">
                        {/* Top row: Title + Status */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-medium text-foreground leading-snug">
                              {product.name}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                              <span className="rounded bg-secondary px-1.5 py-0.5 text-foreground/85">
                                {formatMillions(product.millions)}
                              </span>
                              <span className="rounded bg-secondary px-1.5 py-0.5 text-foreground/85">
                                {product.validity_days} ngày
                              </span>
                            </div>
                          </div>

                          {purchasable ? (
                            <span
                              className={cn(
                                "inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                                isSelected
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-background text-transparent group-hover:border-primary/40"
                              )}
                              aria-hidden="true"
                            >
                              <Check className="size-3" strokeWidth={2} />
                            </span>
                          ) : (
                            <StatusIndicator
                              label={
                                !product.enabled ? "Tạm ngừng" : "Hết tồn kho"
                              }
                              tone="neutral"
                            />
                          )}
                        </div>

                        {/* Price row */}
                        <div className="space-y-0.5">
                          <div className="flex items-baseline gap-1.5">
                            <span className="font-mono text-2xl font-medium tabular-nums text-foreground">
                              {formatVnd(product.retail_vnd)}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              / khóa
                            </span>
                          </div>
                          {unitPerM > 0 && (
                            <p className="font-mono text-xs tabular-nums text-muted-foreground">
                              ~{formatVnd(unitPerM)} / 1M token
                            </p>
                          )}
                        </div>

                        {/* Description (plain text preserving newlines) */}
                        <div className="border-t border-border pt-3">
                          <p className="whitespace-pre-line text-xs leading-5 text-muted-foreground">
                            {product.description}
                          </p>
                        </div>
                      </div>

                      {/* Footer Meta */}
                      <div className="mt-4 flex w-full items-center justify-between gap-2 border-t border-border pt-3 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-muted-foreground">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "size-1.5 rounded-full",
                              purchasable ? "bg-positive" : "bg-muted-foreground"
                            )}
                          />
                          {purchasable
                            ? `Còn ${product.stock} · Tối đa ${cap}/đơn`
                            : "Chưa khả dụng"}
                        </span>

                        {purchasable && (
                          <span
                            className={cn(
                              "font-medium",
                              isSelected
                                ? "text-primary"
                                : "text-muted-foreground group-hover:text-foreground"
                            )}
                          >
                            {isSelected ? "Đang chọn" : "Chọn gói"}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right: Sticky Live Quote & Order Configurator */}
          <aside
            id="shop-configurator"
            className="scroll-mt-20 lg:col-span-4 lg:sticky lg:top-20"
          >
            <Card className="rounded-xl border border-border bg-card py-0 ring-0">
              <CardHeader className="border-b border-border p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="flex items-center gap-2 text-base font-medium">
                      <KeyRound
                        className="size-4 shrink-0 text-primary"
                        strokeWidth={1.5}
                      />
                      <span className="truncate">
                        {selectedProduct ? selectedProduct.name : "Cấu hình đơn hàng"}
                      </span>
                    </CardTitle>
                    <CardDescription className="mt-1 text-xs">
                      Báo giá kiểm tra trực tiếp tồn kho và giá tại thời điểm hiện tại.
                    </CardDescription>
                  </div>

                  {selectedProductId && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label="Cập nhật báo giá mới nhất"
                      disabled={quoteLoading}
                      onClick={() => void fetchQuote(selectedProductId, clampedQty)}
                    >
                      <RefreshCw
                        className={cn("size-3.5", quoteLoading && "animate-spin")}
                        strokeWidth={1.5}
                      />
                    </Button>
                  )}
                </div>
              </CardHeader>

              <CardContent className="p-5 space-y-4">
                {!selectedProduct ? (
                  <div className="py-6 text-center text-sm text-muted-foreground">
                    Chọn một gói khóa khả dụng ở danh sách bên trái để xem báo giá và đặt mua.
                  </div>
                ) : (
                  <>
                    {/* Live Quote Availability Banner */}
                    {quoteLoading ? (
                      <div className="space-y-2 rounded-lg border border-border bg-secondary/30 p-3.5">
                        <Skeleton className="h-4 w-36" />
                        <Skeleton className="h-4 w-48" />
                      </div>
                    ) : quoteError ? (
                      <Alert variant="destructive">
                        <AlertCircle className="size-4" strokeWidth={1.5} />
                        <AlertTitle>Không lấy được báo giá</AlertTitle>
                        <AlertDescription>{quoteError}</AlertDescription>
                      </Alert>
                    ) : quote ? (
                      <div
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs",
                          quote.can_buy
                            ? "border-positive/30 bg-positive/8 text-foreground"
                            : "border-destructive/30 bg-destructive/8 text-destructive"
                        )}
                      >
                        <span className="inline-flex items-center gap-2 font-medium">
                          {quote.can_buy ? (
                            <>
                              <CheckCircle2
                                className="size-4 shrink-0 text-positive"
                                strokeWidth={1.5}
                              />
                              <span>Khả dụng để đặt mua ngay</span>
                            </>
                          ) : (
                            <>
                              <AlertCircle
                                className="size-4 shrink-0 text-destructive"
                                strokeWidth={1.5}
                              />
                              <span>
                                {quote.reason
                                  ? translateErrorReason(quote.reason)
                                  : "Gói tạm thời chưa thể đặt mua"}
                              </span>
                            </>
                          )}
                        </span>
                      </div>
                    ) : null}

                    {/* Quantity Stepper + Presets */}
                    <div className="space-y-2.5 rounded-lg border border-border bg-secondary/30 p-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-medium text-foreground">
                            Số lượng khóa
                          </p>
                          <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            Từ 1 đến {maxQty} · Tồn kho {selectedProduct.stock}
                          </p>
                        </div>

                        <div className="inline-flex items-center rounded-lg border border-border bg-card">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-10 sm:size-9 rounded-r-none"
                            aria-label="Giảm số lượng"
                            disabled={clampedQty <= 1}
                            onClick={() =>
                              setQuantity((q) => Math.max(1, clampQuantity(q, maxQty) - 1))
                            }
                          >
                            <Minus className="size-3.5" strokeWidth={1.5} />
                          </Button>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label="Nhập số lượng khóa"
                            value={clampedQty}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, "");
                              if (!digits) return;
                              setQuantity(
                                clampQuantity(Number.parseInt(digits, 10), maxQty)
                              );
                            }}
                            className="h-10 sm:h-9 w-12 bg-transparent text-center font-mono text-sm tabular-nums text-foreground focus:outline-none"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-10 sm:size-9 rounded-l-none"
                            aria-label="Tăng số lượng"
                            disabled={clampedQty >= maxQty}
                            onClick={() =>
                              setQuantity((q) =>
                                Math.min(maxQty, clampQuantity(q, maxQty) + 1)
                              )
                            }
                          >
                            <Plus className="size-3.5" strokeWidth={1.5} />
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {QUANTITY_PRESETS.filter((n) => n <= maxQty).map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setQuantity(preset)}
                            className={cn(
                              "h-8 sm:h-7 min-w-10 rounded-md border px-2.5 font-mono text-xs tabular-nums transition-colors duration-150",
                              clampedQty === preset
                                ? "border-primary bg-primary/12 font-medium text-primary"
                                : "border-border bg-card text-muted-foreground hover:text-foreground"
                            )}
                          >
                            ×{preset}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Live Cost Summary */}
                    <dl className="space-y-2.5 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-muted-foreground">Tổng hạn mức</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {formatMillions(totalMillions)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-muted-foreground">Thời hạn mỗi khóa</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {selectedProduct.validity_days} ngày
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-muted-foreground">Đơn giá bán lẻ</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {formatVnd(effectiveUnitRetail)}
                        </dd>
                      </div>
                      {perMillionVnd > 0 && (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-muted-foreground">Đơn giá / 1M token</dt>
                          <dd className="font-mono tabular-nums text-muted-foreground">
                            {formatVnd(perMillionVnd)}
                          </dd>
                        </div>
                      )}
                    </dl>

                    {quote?.admin_quote && (
                      <div className="rounded-lg border border-border bg-secondary/40 px-3.5 py-2.5 text-xs text-muted-foreground space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span>Giá nhập CTV</span>
                          <span className="font-mono tabular-nums text-foreground">
                            {formatVnd(quote.admin_quote.wholesale_vnd)} / khóa ·{" "}
                            {formatUsd(quote.admin_quote.debit_usd, 4)}
                          </span>
                        </div>
                        {quote.admin_quote.shortfall_usd != null &&
                          quote.admin_quote.shortfall_usd > 0 && (
                            <p className="font-mono tabular-nums text-destructive">
                              Thiếu số dư ví: {formatUsd(quote.admin_quote.shortfall_usd, 2)}
                            </p>
                          )}
                      </div>
                    )}

                    <Separator />

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">
                        Tổng thanh toán ({clampedQty} khóa)
                      </span>
                      <span className="font-mono text-2xl font-medium tabular-nums text-primary">
                        {formatVnd(effectiveTotalRetail)}
                      </span>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col gap-2 pt-1">
                      <Button
                        type="button"
                        className="h-11 w-full gap-2"
                        disabled={!canProceed || adding}
                        onClick={handleBuyNow}
                      >
                        <span>Mua ngay</span>
                        <ArrowRight className="size-4" strokeWidth={1.5} />
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        className="h-10 w-full gap-2"
                        disabled={!canProceed || adding}
                        onClick={() => void handleAddToCart()}
                      >
                        <ShoppingBag
                          className="size-4 text-muted-foreground"
                          strokeWidth={1.5}
                        />
                        <span>
                          {adding ? "Đang thêm vào giỏ..." : "Thêm vào giỏ hàng"}
                        </span>
                      </Button>
                    </div>
                  </>
                )}
              </CardContent>

              <CardFooter className="flex-col items-start gap-1.5 border-t border-border bg-secondary/20 px-5 py-3.5 text-xs text-muted-foreground">
                <p className="inline-flex items-start gap-1.5">
                  <Clock
                    className="mt-0.5 size-3.5 shrink-0 text-primary"
                    strokeWidth={1.5}
                  />
                  <span>
                    Thời hạn mỗi khóa chỉ bắt đầu tính từ lần gọi API thành công đầu tiên.
                  </span>
                </p>
                <p className="pl-5">
                  Báo giá chưa giữ tồn kho và chưa trừ tiền cho đến khi đơn được xác nhận thanh toán.
                </p>
              </CardFooter>
            </Card>
          </aside>
        </div>

        {/* Mobile / Tablet Sticky Action Bar (scoped to main column, never overlaps sidebar) */}
        {selectedProduct && (
          <div className="sticky bottom-[calc(66px+env(safe-area-inset-bottom))] md:bottom-3 z-30 rounded-xl border border-border bg-card/95 px-3.5 py-2.5 shadow-lg backdrop-blur-sm lg:hidden">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs text-muted-foreground">
                  {formatMillions(selectedProduct.millions)} · {selectedProduct.validity_days} ngày × {clampedQty}
                </p>
                <p className="font-mono text-base font-medium tabular-nums text-foreground">
                  {formatVnd(effectiveTotalRetail)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 px-3 text-xs"
                  onClick={() => {
                    document
                      .getElementById("shop-configurator")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                >
                  Cấu hình
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-10 gap-1.5 px-4 text-xs"
                  disabled={!canProceed || adding}
                  onClick={handleBuyNow}
                >
                  <span>Mua ngay</span>
                  <ArrowRight className="size-3.5" strokeWidth={1.5} />
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
