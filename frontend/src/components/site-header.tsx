"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  LogOut,
  Menu,
  Moon,
  Package,
  ReceiptText,
  ShieldCheck,
  ShoppingBag,
  Sun,
  User,
} from "lucide-react";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useApp } from "@/components/providers";
import { CartSheet } from "@/components/cart-sheet";

export function BrandMark() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="flex size-7 items-center justify-center rounded-lg border border-border bg-card text-primary"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2"
            y="2"
            width="5"
            height="5"
            rx="1.2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <rect
            x="9"
            y="2"
            width="5"
            height="5"
            rx="1.2"
            fill="currentColor"
          />
          <rect
            x="2"
            y="9"
            width="5"
            height="5"
            rx="1.2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M9.5 11.5H14M11.75 9.25V13.75"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="text-base font-medium tracking-tight text-foreground">
        API-GPT
      </span>
    </span>
  );
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-9 text-muted-foreground hover:text-foreground"
      aria-label="Chuyển đổi giao diện sáng tối"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      <Sun
        className="size-4 rotate-0 scale-100 transition-transform duration-150 dark:-rotate-90 dark:scale-0"
        strokeWidth={1.5}
      />
      <Moon
        className="absolute size-4 rotate-90 scale-0 transition-transform duration-150 dark:rotate-0 dark:scale-100"
        strokeWidth={1.5}
      />
    </Button>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, health, cart, setCartOpen, logout } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isAdmin = user?.role === "admin";

  const navItems = [
    { href: "/#goi-khoa", label: "Gói khóa", active: pathname === "/" },
    {
      href: "/orders",
      label: "Đơn hàng",
      active: pathname.startsWith("/orders"),
    },
    ...(isAdmin
      ? [
          {
            href: "/admin",
            label: "Quản trị CTV",
            active: pathname.startsWith("/admin"),
          },
        ]
      : []),
  ];

  async function handleLogout() {
    await logout();
    router.push("/");
  }

  return (
    <>
      <header className="sticky top-0 z-40 h-14 w-full border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-8">
            <Link
              href="/"
              className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
            >
              <BrandMark />
            </Link>

            <nav aria-label="Điều hướng chính" className="hidden md:flex items-center gap-1">
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "inline-flex h-9 items-center rounded-lg px-3 text-sm font-normal transition-colors duration-150",
                    item.active
                      ? "bg-secondary text-foreground font-medium"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {health?.mock_mode && (
              <span className="hidden lg:inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-brand"
                />
                Chế độ sandbox
              </span>
            )}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 gap-2 px-3 text-foreground"
              aria-label={`Mở giỏ hàng (${cart.total_items} sản phẩm)`}
              onClick={() => setCartOpen(true)}
            >
              <ShoppingBag
                className="size-4 text-muted-foreground"
                strokeWidth={1.5}
              />
              <span className="hidden sm:inline text-sm font-normal">
                Giỏ hàng
              </span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {cart.total_items}
              </span>
            </Button>

            <ThemeToggle />

            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="sm"
                      className="hidden sm:inline-flex h-9 gap-2 px-3 font-normal"
                    />
                  }
                >
                  <User
                    className="size-4 text-muted-foreground"
                    strokeWidth={1.5}
                  />
                  <span className="max-w-[140px] truncate text-sm">
                    {user.full_name || user.email}
                  </span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-medium text-foreground">
                        {user.full_name}
                      </span>
                      <span className="text-xs text-muted-foreground truncate">
                        {user.email}
                      </span>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => router.push("/orders")}
                    className="cursor-pointer gap-2"
                  >
                    <ReceiptText className="size-4 text-muted-foreground" strokeWidth={1.5} />
                    <span>Đơn hàng của tôi</span>
                  </DropdownMenuItem>
                  {isAdmin && (
                    <DropdownMenuItem
                      onClick={() => router.push("/admin")}
                      className="cursor-pointer gap-2"
                    >
                      <ShieldCheck className="size-4 text-muted-foreground" strokeWidth={1.5} />
                      <span>Bảng điều khiển CTV</span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={handleLogout}
                    className="cursor-pointer gap-2"
                  >
                    <LogOut className="size-4" strokeWidth={1.5} />
                    <span>Đăng xuất</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Link
                href="/auth"
                className={cn(
                  buttonVariants({ variant: "default", size: "sm" }),
                  "hidden sm:inline-flex h-9 px-3.5"
                )}
              >
                Đăng nhập
              </Link>
            )}

            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="md:hidden size-9"
                    aria-label="Mở trình đơn điều hướng"
                  />
                }
              >
                <Menu className="size-4" strokeWidth={1.5} />
              </SheetTrigger>
              <SheetContent side="right" className="w-[280px] p-0">
                <SheetHeader className="border-b border-border px-5 py-4">
                  <SheetTitle>
                    <BrandMark />
                  </SheetTitle>
                </SheetHeader>
                <div className="flex flex-col gap-1 p-4">
                  <Link
                    href="/#goi-khoa"
                    onClick={() => setMobileOpen(false)}
                    className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm text-foreground hover:bg-secondary"
                  >
                    <Package className="size-4 text-muted-foreground" strokeWidth={1.5} />
                    <span>Gói khóa</span>
                  </Link>
                  <Link
                    href="/orders"
                    onClick={() => setMobileOpen(false)}
                    className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm text-foreground hover:bg-secondary"
                  >
                    <ReceiptText className="size-4 text-muted-foreground" strokeWidth={1.5} />
                    <span>Đơn hàng</span>
                  </Link>
                  {isAdmin && (
                    <Link
                      href="/admin"
                      onClick={() => setMobileOpen(false)}
                      className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm text-foreground hover:bg-secondary"
                    >
                      <ShieldCheck className="size-4 text-muted-foreground" strokeWidth={1.5} />
                      <span>Quản trị CTV</span>
                    </Link>
                  )}
                  <div className="my-2 border-t border-border" />
                  {user ? (
                    <>
                      <div className="px-3 py-2 text-xs text-muted-foreground">
                        <div className="font-medium text-foreground">{user.full_name}</div>
                        <div className="truncate">{user.email}</div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className="mt-1 h-10 justify-start gap-2"
                        onClick={() => {
                          setMobileOpen(false);
                          void handleLogout();
                        }}
                      >
                        <LogOut className="size-4 text-muted-foreground" strokeWidth={1.5} />
                        <span>Đăng xuất</span>
                      </Button>
                    </>
                  ) : (
                    <Link
                      href="/auth"
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        buttonVariants({ variant: "default" }),
                        "h-10 w-full"
                      )}
                    >
                      Đăng nhập hoặc đăng ký
                    </Link>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>

      <CartSheet />
    </>
  );
}
