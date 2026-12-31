"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";
import { useApp } from "@/components/providers";
import {
  ApiError,
  clearCart,
  removeCartItem,
  updateCartItem,
} from "@/lib/api";
import {
  effectiveMaxQuantity,
  formatMillions,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";

export function CartSheet() {
  const { user, cart, cartOpen, setCartOpen, setCart, openAuthDialog } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleQtyChange(productId: string, nextQty: number, maxQty: number) {
    const cap = effectiveMaxQuantity(maxQty);
    if (nextQty < 1 || nextQty > cap) return;
    setBusyId(productId);
    try {
      const updated = await updateCartItem(productId, nextQty);
      setCart(updated);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể cập nhật số lượng trong giỏ hàng.";
      toast.error(msg);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRemove(productId: string) {
    setBusyId(productId);
    try {
      const updated = await removeCartItem(productId);
      setCart(updated);
      toast.success("Đã xóa gói khóa khỏi giỏ hàng");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể xóa gói khóa.";
      toast.error(msg);
    } finally {
      setBusyId(null);
    }
  }

  async function handleClear() {
    setBusyId("__all__");
    try {
      const updated = await clearCart();
      setCart(updated);
      toast.success("Đã làm trống giỏ hàng");
    } catch {
      toast.error("Không thể làm trống giỏ hàng.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Sheet open={cartOpen} onOpenChange={setCartOpen}>
      <SheetContent side="right" className="flex w-full flex-col p-0 sm:max-w-md">
        <SheetHeader className="border-b border-border px-6 py-4">
          <SheetTitle className="flex items-center gap-2 text-base font-medium">
            <ShoppingBag className="size-4 text-muted-foreground" strokeWidth={1.5} />
            <span>Giỏ hàng</span>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              ({cart.total_items})
            </span>
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            Giá và tồn kho sẽ được kiểm tra lại trực tiếp trước khi tạo đơn hàng.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {!user ? (
            <div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-5">
              <p className="text-sm text-foreground font-medium">
                Đăng nhập để lưu giỏ hàng
              </p>
              <p className="text-sm text-muted-foreground">
                Giỏ hàng và lịch sử nhận khóa được gắn với tài khoản cá nhân để bảo vệ khóa API của bạn.
              </p>
              <Button
                type="button"
                className="h-10 px-4"
                onClick={() => {
                  setCartOpen(false);
                  openAuthDialog({ tab: "login" });
                }}
              >
                Đăng nhập ngay
              </Button>
            </div>
          ) : cart.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
              <ShoppingBag className="size-6 text-muted-foreground" strokeWidth={1.5} />
              <p className="text-sm font-medium text-foreground">Giỏ hàng đang trống</p>
              <p className="text-xs text-muted-foreground max-w-[240px]">
                Chọn gói khóa GPT ở danh mục sản phẩm để kiểm tra báo giá và thêm vào giỏ.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {cart.items.map((item) => {
                const cap = effectiveMaxQuantity(item.max_quantity);
                const disabled = busyId === item.product_id || busyId === "__all__";
                const unavailable = !item.enabled || !item.available;

                return (
                  <div
                    key={item.product_id}
                    className="rounded-xl border border-border bg-card p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">
                          {item.name}
                        </p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                          {formatMillions(item.millions)} · {item.validity_days} ngày
                        </p>
                        {unavailable && (
                          <p className="mt-1 text-xs text-destructive">
                            Gói tạm ngừng hoặc hết tồn kho
                          </p>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 text-muted-foreground hover:text-destructive"
                        aria-label={`Xóa ${item.name} khỏi giỏ hàng`}
                        disabled={disabled}
                        onClick={() => handleRemove(item.product_id)}
                      >
                        <Trash2 className="size-4" strokeWidth={1.5} />
                      </Button>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-4">
                      <div className="inline-flex items-center rounded-lg border border-border bg-background">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 rounded-r-none"
                          aria-label="Giảm số lượng"
                          disabled={disabled || item.quantity <= 1}
                          onClick={() =>
                            handleQtyChange(item.product_id, item.quantity - 1, cap)
                          }
                        >
                          <Minus className="size-3.5" strokeWidth={1.5} />
                        </Button>
                        <span className="min-w-9 text-center font-mono text-xs tabular-nums text-foreground">
                          {item.quantity}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 rounded-l-none"
                          aria-label="Tăng số lượng"
                          disabled={disabled || item.quantity >= cap}
                          onClick={() =>
                            handleQtyChange(item.product_id, item.quantity + 1, cap)
                          }
                        >
                          <Plus className="size-3.5" strokeWidth={1.5} />
                        </Button>
                      </div>

                      <div className="text-right">
                        <p className="font-mono text-sm font-medium tabular-nums text-foreground">
                          {formatVnd(item.line_total_vnd)}
                        </p>
                        <p className="font-mono text-xs tabular-nums text-muted-foreground">
                          {formatVnd(item.unit_retail_vnd)} / khóa
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {user && cart.items.length > 0 && (
          <SheetFooter className="border-t border-border bg-card px-6 py-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Tạm tính</span>
              <span className="font-mono text-base font-medium tabular-nums text-foreground">
                {formatVnd(cart.total_retail_vnd)}
              </span>
            </div>
            <Separator className="my-2" />
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-10"
                disabled={busyId !== null}
                onClick={handleClear}
              >
                Xóa giỏ
              </Button>
              <Link
                href="/checkout"
                onClick={() => setCartOpen(false)}
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "h-10 flex-1"
                )}
              >
                Tiếp tục thanh toán
              </Link>
            </div>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
