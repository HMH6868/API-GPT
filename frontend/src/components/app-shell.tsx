"use client";

import React, { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  BookOpen,
  ClipboardList,
  CreditCard,
  ExternalLink,
  FlaskConical,
  KeyRound,
  KeySquare,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Sun,
  Tag,
  User,
  Wallet,
} from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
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
import dynamic from "next/dynamic";
import { BrandMark } from "@/components/brand-logo";
import { useApp } from "@/components/providers";
import { formatUsd } from "@/lib/format";

const CartSheet = dynamic(
  () => import("@/components/cart-sheet").then((m) => m.CartSheet),
  { ssr: false }
);

const SIDEBAR_STORAGE_KEY = "empirex-sidebar-collapsed";
const sidebarListeners = new Set<() => void>();

function subscribeSidebar(callback: () => void) {
  sidebarListeners.add(callback);
  const onStorage = (e: StorageEvent) => {
    if (e.key === SIDEBAR_STORAGE_KEY) callback();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    sidebarListeners.delete(callback);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

function getSidebarSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function getSidebarServerSnapshot(): boolean {
  return false;
}

function setSidebarCollapsed(next: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
  } catch {
    // Ignore storage write errors
  }
  sidebarListeners.forEach((fn) => fn());
}

function getUserInitials(name?: string | null, email?: string | null): string {
  const src = (name || email || "EX").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

const PRIMARY_NAV = [
  { href: "/", label: "Tổng quan", icon: LayoutGrid, exact: true, cta: false },
  { href: "/shop", label: "Mua gói khóa", icon: ShoppingBag, exact: false, cta: true },
  { href: "/keys", label: "Khóa API", icon: KeyRound, exact: false, cta: false },
  { href: "/orders", label: "Đơn hàng", icon: ReceiptText, exact: false, cta: false },
  { href: "/checkout", label: "Thanh toán", icon: CreditCard, exact: false, cta: false },
  { href: "/docs", label: "Hướng dẫn", icon: BookOpen, exact: false, cta: false },
  { href: "/profile", label: "Hồ sơ", icon: User, exact: false, cta: false },
] as const;

const ADMIN_NAV = [
  { href: "/admin", label: "Tổng quan CTV", icon: ShieldCheck, exact: true },
  { href: "/admin/pricing", label: "Giá bán & Danh mục", icon: Tag, exact: false },
  { href: "/admin/orders", label: "Đơn hàng & Đối soát", icon: ClipboardList, exact: false },
  { href: "/admin/keys", label: "Quản lý khóa", icon: KeySquare, exact: false },
  { href: "/admin/refunds", label: "Lịch sử hoàn tiền", icon: RotateCcw, exact: false },
] as const;

export interface AppShellProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  contentClassName?: string;
}

export function AppShell({
  title,
  subtitle,
  actions,
  children,
  contentClassName,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { setTheme } = useTheme();
  const {
    user,
    health,
    adminBalance,
    cart,
    cartOpen,
    setCartOpen,
    openAuthDialog,
    logout,
  } = useApp();

  const collapsed = useSyncExternalStore(
    subscribeSidebar,
    getSidebarSnapshot,
    getSidebarServerSnapshot
  );
  const [mobileOpen, setMobileOpen] = useState(false);

  const isAdmin = user?.role === "admin";

  async function handleLogout() {
    await logout();
    router.push("/");
  }

  function renderNavItems(isCompact: boolean, onNavigate?: () => void) {
    return (
      <div className="flex flex-col gap-4">
        <nav aria-label="Điều hướng chính" className="flex flex-col gap-1">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                title={isCompact ? item.label : undefined}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center rounded-lg border text-sm transition-[color,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isCompact ? "justify-center px-0" : "gap-2.5 px-2.5",
                  active
                    ? "bg-sidebar-accent border-border text-foreground font-medium"
                    : "border-transparent text-muted-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"
                )}
              >
                <Icon
                  className={cn(
                    "size-4 shrink-0",
                    active ? "text-primary" : "text-muted-foreground"
                  )}
                  strokeWidth={1.5}
                />
                {!isCompact && <span className="truncate">{item.label}</span>}
                {!isCompact && item.cta && !active && (
                  <span
                    aria-hidden="true"
                    className="ml-auto size-1.5 shrink-0 rounded-full bg-brand"
                  />
                )}
              </Link>
            );
          })}
        </nav>

        {isAdmin && (
          <div className="border-t border-sidebar-border pt-3">
            {!isCompact && (
              <p className="mb-1.5 px-2.5 text-xs text-muted-foreground">
                Quản trị CTV
              </p>
            )}
            <nav aria-label="Điều hướng quản trị CTV" className="flex flex-col gap-1">
              {[
                ...ADMIN_NAV,
                ...(health?.mock_mode
                  ? [
                      {
                        href: "/admin/sandbox",
                        label: "Phòng test Mock",
                        icon: FlaskConical,
                        exact: false,
                      } as const,
                    ]
                  : []),
              ].map((item) => {
                const Icon = item.icon;
                const active = item.exact
                  ? pathname === item.href
                  : pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    title={isCompact ? item.label : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-9 items-center rounded-lg border text-sm transition-[color,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isCompact ? "justify-center px-0" : "gap-2.5 px-2.5",
                      active
                        ? "bg-sidebar-accent border-border text-foreground font-medium"
                        : "border-transparent text-muted-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-4 shrink-0",
                        active ? "text-primary" : "text-muted-foreground"
                      )}
                      strokeWidth={1.5}
                    />
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </nav>
          </div>
        )}
      </div>
    );
  }

  function renderThemeSegmented(isCompact: boolean) {
    if (isCompact) {
      return (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground hover:text-foreground"
          aria-label="Chuyển đổi giao diện sáng tối"
          onClick={() => {
            const isCurrentlyDark =
              typeof document !== "undefined" &&
              document.documentElement.classList.contains("dark");
            setTheme(isCurrentlyDark ? "light" : "dark");
          }}
        >
          <Sun className="size-4 block dark:hidden" strokeWidth={1.5} />
          <Moon className="size-4 hidden dark:block" strokeWidth={1.5} />
        </Button>
      );
    }

    return (
      <div
        role="group"
        aria-label="Chọn giao diện sáng hoặc tối"
        className="grid flex-1 grid-cols-2 rounded-lg border border-sidebar-border bg-background/60 p-0.5"
      >
        <button
          type="button"
          onClick={() => setTheme("light")}
          className="inline-flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors duration-150 bg-card text-foreground shadow-xs dark:bg-transparent dark:text-muted-foreground dark:shadow-none dark:hover:text-foreground"
        >
          <Sun className="size-3.5" strokeWidth={1.5} />
          <span>Sáng</span>
        </button>
        <button
          type="button"
          onClick={() => setTheme("dark")}
          className="inline-flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors duration-150 bg-transparent text-muted-foreground hover:text-foreground dark:bg-sidebar-accent dark:text-foreground dark:shadow-xs"
        >
          <Moon className="size-3.5" strokeWidth={1.5} />
          <span>Tối</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="flex min-h-screen bg-background">
        {/* Desktop Collapsible Sidebar */}
        <aside
          className={cn(
            "hidden md:sticky md:top-0 md:flex md:h-dvh md:shrink-0 md:flex-col md:overflow-hidden border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
            collapsed ? "md:w-[68px]" : "md:w-[228px]"
          )}
        >
          <div
            className={cn(
              "flex h-14 shrink-0 items-center border-b border-sidebar-border",
              collapsed ? "justify-center px-2" : "justify-between px-3.5"
            )}
          >
            <Link
              href="/"
              className="inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
            >
              <BrandMark compact={collapsed} />
            </Link>
            {!collapsed && (
              <span className="rounded border border-sidebar-border bg-background/50 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                v1.0
              </span>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2.5">
            {renderNavItems(collapsed)}
          </div>

          <div
            className={cn(
              "shrink-0 border-t border-sidebar-border p-2.5",
              collapsed
                ? "flex flex-col items-center gap-1.5"
                : "flex items-center gap-2"
            )}
          >
            {renderThemeSegmented(collapsed)}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label={collapsed ? "Mở rộng thanh điều hướng" : "Thu gọn thanh điều hướng"}
              onClick={() => setSidebarCollapsed(!collapsed)}
            >
              {collapsed ? (
                <PanelLeftOpen className="size-4" strokeWidth={1.5} />
              ) : (
                <PanelLeftClose className="size-4" strokeWidth={1.5} />
              )}
            </Button>
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Sticky Top Header Bar */}
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-background/90 px-4 backdrop-blur-sm sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              {/* Mobile Drawer Trigger */}
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                <SheetTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="md:hidden size-10 shrink-0"
                      aria-label="Mở thanh điều hướng"
                    />
                  }
                >
                  <Menu className="size-4" strokeWidth={1.5} />
                </SheetTrigger>
                <SheetContent
                  side="left"
                  className="flex w-[260px] flex-col bg-sidebar p-0"
                >
                  <SheetHeader className="flex h-14 flex-row items-center justify-between border-b border-sidebar-border px-4 py-0">
                    <SheetTitle className="flex items-center gap-2">
                      <BrandMark />
                    </SheetTitle>
                  </SheetHeader>
                  <div className="flex-1 overflow-y-auto p-3">
                    {renderNavItems(false, () => setMobileOpen(false))}
                  </div>
                  <div className="border-t border-sidebar-border p-3">
                    {renderThemeSegmented(false)}
                  </div>
                </SheetContent>
              </Sheet>

              <div className="min-w-0">
                <h1 className="truncate text-sm font-medium text-foreground sm:text-base">
                  {title}
                </h1>
                {subtitle && (
                  <p className="hidden truncate text-xs text-muted-foreground sm:block">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {actions}

              <Link
                href="/docs"
                className="hidden lg:inline-flex h-8 items-center rounded-md px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
              >
                Hướng dẫn
              </Link>

              <Link
                href="/keys"
                className="hidden lg:inline-flex h-8 items-center rounded-md px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
              >
                Khóa API
              </Link>

              {health?.mock_mode && (
                <span className="hidden xl:inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-brand"
                  />
                  <span>Sandbox</span>
                </span>
              )}

              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-10 sm:h-9 gap-1.5 px-2.5 text-foreground"
                aria-label={`Mở giỏ hàng (${cart.total_items} sản phẩm)`}
                onClick={() => setCartOpen(true)}
              >
                <ShoppingBag
                  className="size-4 text-muted-foreground"
                  strokeWidth={1.5}
                />
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {cart.total_items}
                </span>
              </Button>

              {isAdmin && adminBalance && (
                <div className="hidden sm:inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs">
                  <Wallet
                    className="size-3.5 text-primary"
                    strokeWidth={1.5}
                  />
                  <span className="font-mono font-medium tabular-nums text-foreground">
                    {formatUsd(adminBalance.balance_usd, 2)}
                  </span>
                  {adminBalance.topup_url && (
                    <a
                      href={adminBalance.topup_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 border-l border-border pl-2 font-medium text-primary hover:underline underline-offset-4"
                    >
                      <span>Nạp tiền</span>
                      <ExternalLink className="size-3" strokeWidth={1.5} />
                    </a>
                  )}
                </div>
              )}

              {user ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-9 gap-2 rounded-lg border-border bg-card px-2 pr-2.5 font-normal"
                      />
                    }
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary font-mono text-[11px] font-medium text-primary-foreground">
                      {getUserInitials(user.full_name, user.email)}
                    </span>
                    <span className="hidden sm:inline max-w-[120px] truncate text-xs text-foreground">
                      {user.full_name || user.email}
                    </span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="font-normal">
                        <div className="flex flex-col gap-1">
                          <span className="text-sm font-medium text-foreground truncate">
                            {user.full_name}
                          </span>
                          <span className="text-xs text-muted-foreground truncate">
                            {user.email}
                          </span>
                          <span className="mt-0.5 inline-flex w-fit items-center gap-1.5 rounded border border-border bg-secondary/60 px-2 py-0.5 text-[11px] font-medium text-foreground">
                            <span
                              aria-hidden="true"
                              className={cn(
                                "size-1.5 rounded-full",
                                isAdmin ? "bg-primary" : "bg-positive"
                              )}
                            />
                            {isAdmin ? "Quản trị CTV" : "Khách hàng"}
                          </span>
                        </div>
                      </DropdownMenuLabel>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => router.push("/")}
                      className="cursor-pointer gap-2"
                    >
                      <LayoutGrid className="size-4 text-muted-foreground" strokeWidth={1.5} />
                      <span>Tổng quan</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => router.push("/keys")}
                      className="cursor-pointer gap-2"
                    >
                      <KeyRound className="size-4 text-muted-foreground" strokeWidth={1.5} />
                      <span>Khóa API</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => router.push("/profile")}
                      className="cursor-pointer gap-2"
                    >
                      <User className="size-4 text-muted-foreground" strokeWidth={1.5} />
                      <span>Hồ sơ</span>
                    </DropdownMenuItem>
                    {isAdmin && (
                      <DropdownMenuItem
                        onClick={() => router.push("/admin")}
                        className="cursor-pointer gap-2"
                      >
                        <ShieldCheck className="size-4 text-muted-foreground" strokeWidth={1.5} />
                        <span>Quản trị CTV</span>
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
                <Button
                  type="button"
                  size="sm"
                  className="h-9 px-3.5"
                  onClick={() => openAuthDialog({ tab: "login" })}
                >
                  Đăng nhập
                </Button>
              )}
            </div>
          </header>

          {/* Page Content */}
          <main
            id="main-content"
            className={cn(
              "w-full flex-1 p-3.5 pb-24 sm:p-5 sm:pb-24 md:pb-6 lg:p-6",
              contentClassName
            )}
          >
            {children}
          </main>
        </div>
      </div>

      {/* Mobile Bottom Navigation Bar (<= 5 primary tabs, >= 44px touch targets) */}
      <nav
        aria-label="Điều hướng nhanh di động"
        className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur-sm pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-[58px] px-1">
          {[
            { href: "/", label: "Tổng quan", icon: LayoutGrid, exact: true },
            { href: "/shop", label: "Mua gói", icon: ShoppingBag, exact: false },
            { href: "/keys", label: "Khóa API", icon: KeyRound, exact: false },
            { href: "/orders", label: "Đơn hàng", icon: ReceiptText, exact: false },
            isAdmin
              ? { href: "/admin", label: "Quản trị", icon: ShieldCheck, exact: false }
              : { href: "/profile", label: "Hồ sơ", icon: User, exact: false },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = tab.exact
              ? pathname === tab.href
              : pathname === tab.href || pathname.startsWith(`${tab.href}/`);

            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex flex-col items-center justify-center gap-0.5 rounded-lg min-h-[44px] text-[11px] font-medium transition-colors duration-150",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-10 items-center justify-center rounded-full transition-colors duration-150",
                    active ? "bg-secondary text-foreground" : "text-muted-foreground"
                  )}
                >
                  <Icon className="size-4" strokeWidth={1.6} />
                </span>
                <span className="truncate max-w-full px-0.5">{tab.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {cartOpen && <CartSheet />}
    </>
  );
}
