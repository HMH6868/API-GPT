"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "@/components/app-shell";
import { useApp } from "@/components/providers";

function getAdminPageMeta(pathname: string): { title: string; subtitle: string } {
  if (pathname.startsWith("/admin/pricing")) {
    return {
      title: "Giá bán & Danh mục",
      subtitle: "Quản trị giá bán lẻ cửa hàng, giá nhập CTV và biên lợi nhuận",
    };
  }
  if (pathname.startsWith("/admin/orders")) {
    return {
      title: "Đơn hàng & Đối soát",
      subtitle: "Theo dõi đơn nội bộ, đơn CTV InfinityAPI và sổ cái giao dịch ví",
    };
  }
  if (pathname.startsWith("/admin/keys")) {
    return {
      title: "Quản lý khóa",
      subtitle: "Tra cứu khóa đại lý đã che, kiểm tra mức dùng token và hoàn tiền",
    };
  }
  if (pathname.startsWith("/admin/refunds")) {
    return {
      title: "Lịch sử hoàn tiền",
      subtitle: "Theo dõi yêu cầu hoàn tiền và đối khớp giao dịch ví resell_refund",
    };
  }
  if (pathname.startsWith("/admin/sandbox")) {
    return {
      title: "Phòng test Mock API",
      subtitle: "Mô phỏng phản hồi InfinityAPI Resell, bơm lỗi, duyệt hoàn tiền và kiểm thử end-to-end",
    };
  }
  return {
    title: "Tổng quan CTV",
    subtitle: "Số dư ví InfinityAPI, doanh thu bán lẻ, chi phí nhập và đơn cần đối soát",
  };
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, authLoading, openAuthDialog } = useApp();
  const meta = getAdminPageMeta(pathname || "/admin");

  if (authLoading) {
    return (
      <AppShell title={meta.title} subtitle={meta.subtitle}>
        <div className="space-y-4">
          <Skeleton className="h-8 w-52" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
      </AppShell>
    );
  }

  if (!user || user.role !== "admin") {
    return (
      <AppShell title="Quản trị CTV" subtitle="Khu vực dành riêng cho tài khoản đại lý">
        <div className="flex min-h-[60vh] items-center justify-center">
          <Card className="w-full max-w-md rounded-xl border border-border bg-card p-6 space-y-4 ring-0">
            <div className="flex items-center gap-2.5 text-destructive">
              <ShieldAlert className="size-5" strokeWidth={1.5} />
              <h2 className="text-lg font-medium text-foreground">
                Khu vực dành riêng cho quản trị CTV
              </h2>
            </div>
            <p className="text-sm leading-6 text-muted-foreground">
              {user
                ? "Tài khoản hiện tại không có quyền quản trị để xem số dư ví, giá nhập, khóa đại lý và hoàn tiền."
                : "Đăng nhập bằng tài khoản quản trị để truy cập bảng điều khiển CTV."}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!user ? (
                <Button
                  type="button"
                  className="h-10"
                  onClick={() =>
                    openAuthDialog({
                      tab: "login",
                      nextPath: pathname || "/admin",
                    })
                  }
                >
                  Đăng nhập quản trị
                </Button>
              ) : null}
              <Link
                href="/"
                className={cn(buttonVariants({ variant: "outline" }), "h-10")}
              >
                Về trang tổng quan
              </Link>
            </div>
          </Card>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell title={meta.title} subtitle={meta.subtitle}>
      {children}
    </AppShell>
  );
}
