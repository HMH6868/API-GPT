"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  ReceiptText,
  RotateCcw,
  ShieldAlert,
  Tag,
} from "lucide-react";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { BrandMark, ThemeToggle } from "@/components/site-header";
import { useApp } from "@/components/providers";

const ADMIN_NAV = [
  { href: "/admin", label: "Tổng quan", icon: LayoutDashboard, exact: true },
  { href: "/admin/pricing", label: "Giá bán và danh mục", icon: Tag, exact: false },
  { href: "/admin/orders", label: "Đơn hàng và đối soát", icon: ReceiptText, exact: false },
  { href: "/admin/keys", label: "Tra cứu khóa và hoàn tiền", icon: KeyRound, exact: false },
  { href: "/admin/refunds", label: "Lịch sử hoàn tiền", icon: RotateCcw, exact: false },
] as const;

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, authLoading, health, logout } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);

  async function handleLogout() {
    await logout();
    router.push("/auth");
  }

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="w-full max-w-md space-y-3">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (!user || user.role !== "admin") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md rounded-xl border border-border bg-card p-6 space-y-4 ring-0">
          <div className="flex items-center gap-2.5 text-destructive">
            <ShieldAlert className="size-5" strokeWidth={1.5} />
            <h1 className="text-lg font-medium text-foreground">
              Khu vực dành riêng cho quản trị CTV
            </h1>
          </div>
          <p className="text-sm leading-6 text-muted-foreground">
            {user
              ? "Tài khoản hiện tại không có quyền quản trị để xem số dư ví, giá nhập, khóa đại lý và hoàn tiền."
              : "Đăng nhập bằng tài khoản quản trị để truy cập bảng điều khiển CTV."}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!user ? (
              <Link
                href={`/auth?next=${encodeURIComponent(pathname || "/admin")}`}
                className={cn(buttonVariants({ variant: "default" }), "h-10")}
              >
                Đăng nhập quản trị
              </Link>
            ) : null}
            <Link
              href="/"
              className={cn(buttonVariants({ variant: "outline" }), "h-10")}
            >
              Về trang cửa hàng
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const navList = (onNavigate?: () => void) => (
    <nav aria-label="Điều hướng quản trị" className="flex flex-col gap-1">
      {ADMIN_NAV.map((item) => {
        const Icon = item.icon;
        const active = item.exact
          ? pathname === item.href
          : pathname.startsWith(item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            className={cn(
              "flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm transition-[color,background-color] duration-150",
              active
                ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
            )}
          >
            <Icon
              className={cn(
                "size-4 shrink-0",
                active ? "text-primary" : "text-muted-foreground"
              )}
              strokeWidth={1.5}
            />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop 240px Sidebar */}
      <aside className="hidden lg:flex lg:w-[240px] lg:shrink-0 lg:flex-col border-r border-sidebar-border bg-sidebar">
        <div className="flex h-14 items-center justify-between border-b border-sidebar-border px-4">
          <Link href="/admin" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md">
            <BrandMark />
          </Link>
          {health?.mock_mode && (
            <span className="inline-flex items-center gap-1 rounded border border-sidebar-border bg-background/60 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-brand" />
              Mock
            </span>
          )}
        </div>

        <div className="flex flex-1 flex-col justify-between p-4">
          <div className="space-y-6">
            <div>
              <p className="mb-2 px-3 text-xs text-muted-foreground">
                Vận hành đại lý
              </p>
              {navList()}
            </div>
          </div>

          <div className="space-y-2 border-t border-sidebar-border pt-4">
            <div className="px-3 pb-1">
              <p className="text-xs font-medium text-sidebar-foreground truncate">
                {user.full_name}
              </p>
              <p className="text-xs text-muted-foreground truncate">
                {user.email}
              </p>
            </div>
            <Link
              href="/"
              className="flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
            >
              <ArrowLeft className="size-4 shrink-0" strokeWidth={1.5} />
              <span>Về trang cửa hàng</span>
            </Link>
            <div className="flex items-center justify-between px-1 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-9 gap-2 px-2 text-muted-foreground hover:text-destructive"
                onClick={() => void handleLogout()}
              >
                <LogOut className="size-4" strokeWidth={1.5} />
                <span>Đăng xuất</span>
              </Button>
              <ThemeToggle />
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-background/95 px-4 backdrop-blur-sm lg:hidden">
          <div className="flex items-center gap-3">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-9"
                    aria-label="Mở thanh điều hướng quản trị"
                  />
                }
              >
                <Menu className="size-4" strokeWidth={1.5} />
              </SheetTrigger>
              <SheetContent side="left" className="w-[260px] p-0 bg-sidebar">
                <SheetHeader className="border-b border-sidebar-border px-4 py-3.5">
                  <SheetTitle>
                    <BrandMark />
                  </SheetTitle>
                </SheetHeader>
                <div className="flex flex-1 flex-col justify-between p-4">
                  {navList(() => setMobileOpen(false))}
                  <div className="mt-6 space-y-2 border-t border-sidebar-border pt-4">
                    <Link
                      href="/"
                      onClick={() => setMobileOpen(false)}
                      className="flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                    >
                      <ArrowLeft className="size-4" strokeWidth={1.5} />
                      <span>Về trang cửa hàng</span>
                    </Link>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-9 w-full justify-start gap-2.5 px-3 text-muted-foreground hover:text-destructive"
                      onClick={() => {
                        setMobileOpen(false);
                        void handleLogout();
                      }}
                    >
                      <LogOut className="size-4" strokeWidth={1.5} />
                      <span>Đăng xuất</span>
                    </Button>
                  </div>
                </div>
              </SheetContent>
            </Sheet>
            <BrandMark />
          </div>
          <ThemeToggle />
        </header>

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6 lg:p-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
