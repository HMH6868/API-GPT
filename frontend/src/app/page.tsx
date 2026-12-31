"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowDown,
  Clock,
  KeyRound,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { SiteHeader } from "@/components/site-header";
import { HeroEstimator } from "@/components/hero-estimator";
import { QuoteDialog } from "@/components/quote-dialog";
import { QuickstartTabs } from "@/components/quickstart-tabs";
import { StatusIndicator } from "@/components/status-badge";
import { useApp } from "@/components/providers";
import { addCartItem, ApiError, getProducts } from "@/lib/api";
import {
  clampQuantity,
  effectiveMaxQuantity,
  formatMillions,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { CustomerProduct } from "@/lib/types";

export default function StorefrontPage() {
  const router = useRouter();
  const { user, health, setCart, setCartOpen } = useApp();
  const [products, setProducts] = useState<CustomerProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [validityFilter, setValidityFilter] = useState<string>("all");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [addingId, setAddingId] = useState<string | null>(null);

  const [quoteProductTarget, setQuoteProductTarget] =
    useState<CustomerProduct | null>(null);
  const [quoteInitialQty, setQuoteInitialQty] = useState(1);
  const [quoteOpen, setQuoteOpen] = useState(false);

  const gptBaseUrl = health?.gpt_base_url || "https://api.infinityapi.pro/v1";

  async function loadProducts() {
    setLoading(true);
    setError(null);
    try {
      const list = await getProducts();
      setProducts(list);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể kết nối máy chủ danh mục sản phẩm.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await getProducts();
        if (!cancelled) {
          setProducts(list);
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
    if (validityFilter === "all") return products;
    const days = Number.parseInt(validityFilter, 10);
    return products.filter((p) => p.validity_days === days);
  }, [products, validityFilter]);

  function getQty(product: CustomerProduct): number {
    const id = product.product_id || product.id;
    const max = effectiveMaxQuantity(product.max_quantity);
    return clampQuantity(quantities[id] ?? 1, max);
  }

  function setQty(product: CustomerProduct, next: number) {
    const id = product.product_id || product.id;
    const max = effectiveMaxQuantity(product.max_quantity);
    setQuantities((prev) => ({
      ...prev,
      [id]: clampQuantity(next, max),
    }));
  }

  function openQuote(product: CustomerProduct, qty: number) {
    setQuoteProductTarget(product);
    setQuoteInitialQty(qty);
    setQuoteOpen(true);
  }

  async function handleQuickAdd(product: CustomerProduct) {
    const productId = product.product_id || product.id;
    const qty = getQty(product);

    if (!user) {
      router.push(`/auth?next=${encodeURIComponent("/")}`);
      return;
    }

    setAddingId(productId);
    try {
      const updated = await addCartItem(productId, qty);
      setCart(updated);
      setCartOpen(true);
      toast.success(`Đã thêm ${qty} khóa vào giỏ hàng`);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể thêm gói khóa vào giỏ hàng.";
      toast.error(msg);
    } finally {
      setAddingId(null);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />

      <main id="main-content" className="flex-1">
        {/* Asymmetric Hero */}
        <section className="border-b border-border">
          <div className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12 animate-quiet-enter">
              <div className="lg:col-span-5 space-y-6">
                <div className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-positive"
                  />
                  <span>Kết nối trực tiếp InfinityAPI Resell</span>
                </div>

                <h1 className="text-[36px] leading-[1.08] font-medium tracking-[-0.02em] text-foreground sm:text-[44px] lg:text-[52px]">
                  Khóa API GPT theo hạn mức token minh bạch
                </h1>

                <p className="max-w-[34rem] text-base leading-7 text-muted-foreground sm:text-lg">
                  Mua khóa theo đúng dung lượng sử dụng, nhận khóa ngay sau khi xác nhận thanh toán và quản lý lịch sử đơn tập trung trên một tài khoản.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <a
                    href="#goi-khoa"
                    className={cn(
                      buttonVariants({ variant: "default" }),
                      "h-11 gap-2 px-5 text-sm"
                    )}
                  >
                    <span>Xem gói khóa</span>
                    <ArrowDown className="size-4" strokeWidth={1.5} />
                  </a>
                  <a
                    href="#tai-lieu"
                    className={cn(
                      buttonVariants({ variant: "outline" }),
                      "h-11 px-5 text-sm"
                    )}
                  >
                    Tài liệu sử dụng
                  </a>
                </div>
              </div>

              <div className="lg:col-span-7">
                <HeroEstimator
                  products={products}
                  loading={loading}
                  gptBaseUrl={gptBaseUrl}
                  onRequestQuote={openQuote}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Package Catalog */}
        <section
          id="goi-khoa"
          className="mx-auto max-w-[1440px] px-4 py-14 sm:px-6 lg:px-8"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-2xl font-medium tracking-tight text-foreground sm:text-3xl">
                Danh mục gói khóa GPT
              </h2>
              <p className="text-sm text-muted-foreground">
                Thời hạn mỗi khóa chỉ bắt đầu tính từ lần gọi API thành công đầu tiên.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Lọc gói theo thời hạn"
                className="inline-flex items-center rounded-lg border border-border bg-card p-1"
              >
                <button
                  type="button"
                  onClick={() => setValidityFilter("all")}
                  className={cn(
                    "h-8 rounded-md px-3 text-sm transition-colors duration-150",
                    validityFilter === "all"
                      ? "bg-secondary font-medium text-foreground"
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
                      "h-8 rounded-md px-3 text-sm tabular-nums transition-colors duration-150",
                      validityFilter === String(days)
                        ? "bg-secondary font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {days} ngày
                  </button>
                ))}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 gap-2"
                onClick={() => void loadProducts()}
                disabled={loading}
              >
                <RefreshCw className="size-4 text-muted-foreground" strokeWidth={1.5} />
                <span>Làm mới</span>
              </Button>
            </div>
          </div>

          {error && (
            <Alert variant="destructive" className="mt-6">
              <AlertCircle className="size-4" strokeWidth={1.5} />
              <AlertTitle>Không tải được danh mục gói khóa</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {loading ? (
            <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <Card key={idx} className="p-6 space-y-4">
                  <Skeleton className="h-5 w-44" />
                  <Skeleton className="h-8 w-32" />
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-10 w-full" />
                </Card>
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="mt-8 rounded-xl border border-border bg-card p-10 text-center">
              <p className="text-sm font-medium text-foreground">
                Không có gói khóa phù hợp với bộ lọc hiện tại
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Chọn mục Tất cả để xem toàn bộ gói đang mở bán.
              </p>
            </div>
          ) : (
            <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredProducts.map((product) => {
                const productId = product.product_id || product.id;
                const cap = effectiveMaxQuantity(product.max_quantity);
                const purchasable =
                  product.enabled && product.available && product.stock > 0 && cap >= 1;
                const qty = getQty(product);

                return (
                  <Card
                    key={productId}
                    className={cn(
                      "flex flex-col justify-between rounded-xl border border-border bg-card py-0 ring-0 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:shadow-none",
                      !purchasable && "opacity-75"
                    )}
                  >
                    <CardHeader className="p-6 pb-4">
                      <div className="flex items-start justify-between gap-3">
                        <CardTitle className="text-base font-medium text-foreground">
                          {product.name}
                        </CardTitle>
                        <StatusIndicator
                          label={
                            !product.enabled
                              ? "Tạm ẩn"
                              : !product.available || product.stock <= 0
                              ? "Hết tồn kho"
                              : `Còn ${product.stock}`
                          }
                          tone={purchasable ? "positive" : "neutral"}
                        />
                      </div>

                      <div className="mt-3 flex items-baseline gap-2">
                        <span className="font-mono text-2xl font-medium tabular-nums text-foreground">
                          {formatVnd(product.retail_vnd)}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          / khóa
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
                        <span>{formatMillions(product.millions)}</span>
                        <span>Hạn {product.validity_days} ngày</span>
                        <span>Tối đa {cap} / đơn</span>
                      </div>
                    </CardHeader>

                    <CardContent className="flex-1 px-6 pb-5">
                      {product.description ? (
                        <p className="whitespace-pre-line text-sm leading-6 text-muted-foreground">
                          {product.description}
                        </p>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          Khóa API chuẩn OpenAI tương thích với điểm cuối {gptBaseUrl}.
                        </p>
                      )}
                    </CardContent>

                    <CardFooter className="flex flex-col gap-3 border-t border-border bg-secondary/25 p-5">
                      <div className="flex w-full items-center justify-between gap-3">
                        <span className="text-xs text-muted-foreground">
                          Số lượng mua
                        </span>
                        <div className="inline-flex items-center rounded-lg border border-border bg-card">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8 rounded-r-none"
                            aria-label={`Giảm số lượng ${product.name}`}
                            disabled={!purchasable || qty <= 1}
                            onClick={() => setQty(product, qty - 1)}
                          >
                            <Minus className="size-3.5" strokeWidth={1.5} />
                          </Button>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Số lượng cho ${product.name}`}
                            disabled={!purchasable}
                            value={qty}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, "");
                              if (!digits) return;
                              setQty(product, Number.parseInt(digits, 10));
                            }}
                            className="h-8 w-11 bg-transparent text-center font-mono text-xs tabular-nums text-foreground focus:outline-none disabled:opacity-50"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8 rounded-l-none"
                            aria-label={`Tăng số lượng ${product.name}`}
                            disabled={!purchasable || qty >= cap}
                            onClick={() => setQty(product, qty + 1)}
                          >
                            <Plus className="size-3.5" strokeWidth={1.5} />
                          </Button>
                        </div>
                      </div>

                      <div className="flex w-full items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          className="h-10 gap-1.5"
                          disabled={!purchasable || addingId === productId}
                          onClick={() => void handleQuickAdd(product)}
                        >
                          <ShoppingBag
                            className="size-4 text-muted-foreground"
                            strokeWidth={1.5}
                          />
                          <span>Thêm giỏ</span>
                        </Button>
                        <Button
                          type="button"
                          className="h-10 flex-1"
                          disabled={!purchasable}
                          onClick={() => openQuote(product, qty)}
                        >
                          {purchasable ? "Xem báo giá" : "Tạm hết hàng"}
                        </Button>
                      </div>
                    </CardFooter>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {/* Technical Integration & Usage Docs */}
        <section
          id="tai-lieu"
          className="border-t border-border bg-secondary/20"
        >
          <div className="mx-auto max-w-[1440px] px-4 py-14 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-5 space-y-5">
                <div className="space-y-2">
                  <h2 className="text-2xl font-medium tracking-tight text-foreground">
                    Kết nối nhanh với SDK OpenAI
                  </h2>
                  <p className="text-sm leading-6 text-muted-foreground">
                    Mỗi khóa sau khi giao có thể dùng trực tiếp với thư viện OpenAI chính thức, chỉ cần trỏ Base URL về cổng InfinityAPI.
                  </p>
                </div>

                <div className="space-y-3 rounded-xl border border-border bg-card p-5">
                  <div className="flex items-start gap-3">
                    <KeyRound
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      strokeWidth={1.5}
                    />
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-foreground">
                        Base URL tiêu chuẩn
                      </p>
                      <p className="font-mono text-xs text-primary break-all">
                        {gptBaseUrl}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 border-t border-border pt-3">
                    <Clock
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      strokeWidth={1.5}
                    />
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-foreground">
                        Cách tính thời hạn sử dụng
                      </p>
                      <p className="text-xs leading-5 text-muted-foreground">
                        Số ngày hiệu lực (30 ngày hoặc 90 ngày) được tính từ thời điểm khóa thực hiện lời gọi API thành công đầu tiên.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 border-t border-border pt-3">
                    <ShieldCheck
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      strokeWidth={1.5}
                    />
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-foreground">
                        Lưu trữ khóa an toàn theo đơn hàng
                      </p>
                      <p className="text-xs leading-5 text-muted-foreground">
                        Khóa đã mua luôn có thể xem lại trong mục{" "}
                        <Link
                          href="/orders"
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          Đơn hàng
                        </Link>{" "}
                        thuộc tài khoản của bạn.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7">
                <QuickstartTabs baseUrl={gptBaseUrl} />
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-background">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-6 text-xs text-muted-foreground sm:px-6 lg:px-8">
          <span>API-GPT — Cổng cung cấp khóa API GPT</span>
          <span className="font-mono">Endpoint: {gptBaseUrl}</span>
        </div>
      </footer>

      <QuoteDialog
        key={`${quoteProductTarget?.product_id || quoteProductTarget?.id || "none"}-${quoteInitialQty}-${quoteOpen ? "open" : "closed"}`}
        product={quoteProductTarget}
        initialQuantity={quoteInitialQty}
        open={quoteOpen}
        onOpenChange={setQuoteOpen}
      />
    </div>
  );
}
