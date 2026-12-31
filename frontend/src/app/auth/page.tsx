"use client";

import React, { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { BrandMark } from "@/components/brand-logo";
import { AuthForm } from "@/components/auth-dialog";
import { useApp } from "@/components/providers";
import type { UserPublic } from "@/lib/types";

function AuthPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") || "/";
  const { health, refreshUser } = useApp();

  function handleSuccess(user: UserPublic) {
    if (user.role === "admin" && nextPath === "/") {
      router.push("/admin");
    } else {
      router.push(nextPath.startsWith("/") ? nextPath : "/");
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 py-6 sm:py-10">
      <div className="space-y-1">
        <div className="mb-2 flex justify-center">
          <BrandMark />
        </div>
        <h2 className="sr-only">Đăng nhập hoặc đăng ký</h2>
        <p className="text-center text-sm text-muted-foreground">
          Đăng nhập để mua gói khóa, lưu lịch sử đơn hàng và truy cập kho khóa cá nhân.
        </p>
      </div>

      <AuthForm
        idPrefix="page-auth"
        health={health}
        refreshUser={refreshUser}
        onSuccess={handleSuccess}
        framed={true}
      />
    </div>
  );
}

export default function AuthPage() {
  return (
    <AppShell
      title="Tài khoản"
      subtitle="Đăng nhập hoặc tạo tài khoản EmpireX × GPT"
    >
      <Suspense
        fallback={
          <div className="mx-auto max-w-md py-12 text-sm text-muted-foreground">
            Đang tải biểu mẫu xác thực...
          </div>
        }
      >
        <AuthPageInner />
      </Suspense>
    </AppShell>
  );
}
