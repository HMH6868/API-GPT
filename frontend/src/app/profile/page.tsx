"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock, User } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "@/components/app-shell";
import { StatusIndicator } from "@/components/status-badge";
import { useApp } from "@/components/providers";
import {
  ApiError,
  changePassword,
  getMyDashboard,
  updateProfile,
} from "@/lib/api";
import { formatDateTime, translateErrorReason } from "@/lib/format";
import type { CustomerDashboardStats } from "@/lib/types";

function getInitials(name?: string | null, email?: string | null): string {
  const src = (name || email || "EX").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

export default function ProfileSettingsPage() {
  const { user, authLoading, refreshUser, openAuthDialog } = useApp();

  const [stats, setStats] = useState<CustomerDashboardStats | null>(null);

  // Profile update form
  const [fullName, setFullName] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // Password change form
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState(false);

  const curPwdRef = useRef<HTMLInputElement>(null);
  const newPwdRef = useRef<HTMLInputElement>(null);
  const confirmPwdRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setFullName(user.full_name || "");
      try {
        const dash = await getMyDashboard();
        if (!cancelled) setStats(dash.stats);
      } catch {
        // Non-blocking summary fetch
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  async function handleUpdateProfile(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = fullName.trim();
    const charLen = Array.from(trimmed).length;
    if (charLen < 2 || charLen > 80) {
      setProfileError("Họ và tên phải từ 2 đến 80 ký tự.");
      nameRef.current?.focus();
      return;
    }

    setProfileSaving(true);
    setProfileError(null);
    try {
      await updateProfile(trimmed);
      await refreshUser();
      toast.success("Đã cập nhật thông tin hồ sơ");
    } catch (err) {
      setProfileError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể cập nhật thông tin hồ sơ."
      );
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdSuccess(false);

    if (!currentPassword) {
      setPwdError("Nhập mật khẩu hiện tại của bạn.");
      curPwdRef.current?.focus();
      return;
    }
    if (newPassword.length < 8) {
      setPwdError("Mật khẩu mới cần tối thiểu 8 ký tự.");
      newPwdRef.current?.focus();
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError("Mật khẩu xác nhận không khớp mật khẩu mới.");
      confirmPwdRef.current?.focus();
      return;
    }

    setPwdSaving(true);
    setPwdError(null);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdSuccess(true);
      toast.success("Đã đổi mật khẩu thành công");
    } catch (err) {
      setPwdError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể đổi mật khẩu. Kiểm tra lại mật khẩu hiện tại."
      );
    } finally {
      setPwdSaving(false);
    }
  }

  const isAdmin = user?.role === "admin";

  return (
    <AppShell
      title="Cài đặt hồ sơ"
      subtitle="Quản lý thông tin tài khoản và bảo mật mật khẩu"
    >
      <div className="w-full space-y-5">
        {authLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-44 w-full rounded-xl" />
            <Skeleton className="h-48 w-full rounded-xl" />
          </div>
        ) : !user ? (
          <Card className="rounded-xl border border-border bg-card p-8 text-center space-y-3 ring-0">
            <User
              className="mx-auto size-7 text-muted-foreground"
              strokeWidth={1.5}
            />
            <p className="text-base font-medium text-foreground">
              Đăng nhập để quản lý hồ sơ cá nhân
            </p>
            <p className="text-sm text-muted-foreground">
              Cập nhật họ tên hiển thị và đổi mật khẩu tài khoản API-GPT của bạn.
            </p>
            <div className="pt-1">
              <Button
                type="button"
                className="h-10 px-5"
                onClick={() => openAuthDialog({ tab: "login" })}
              >
                Đăng nhập ngay
              </Button>
            </div>
          </Card>
        ) : (
          <>
            {/* Identity Summary Card */}
            <Card className="rounded-xl border border-border bg-card p-5 space-y-5 ring-0">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary font-mono text-base font-medium text-primary-foreground">
                    {getInitials(user.full_name, user.email)}
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-medium text-foreground">
                      {user.full_name}
                    </h2>
                    <p className="truncate text-sm text-muted-foreground">
                      {user.email}
                    </p>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                      Tạo tài khoản: {formatDateTime(user.created_at)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <StatusIndicator
                    label={isAdmin ? "Quản trị CTV" : "Khách hàng"}
                    tone={isAdmin ? "info" : "neutral"}
                  />
                  <StatusIndicator label="Đang hoạt động" tone="positive" />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-3">
                <div className="rounded-lg border border-border bg-secondary/35 p-3.5">
                  <p className="text-xs text-muted-foreground">Tổng đơn hàng</p>
                  <p className="mt-1 font-mono text-xl font-medium tabular-nums text-foreground">
                    {stats?.total_orders ?? 0}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3.5">
                  <p className="text-xs text-muted-foreground">Khóa sở hữu</p>
                  <p className="mt-1 font-mono text-xl font-medium tabular-nums text-primary">
                    {stats?.total_keys ?? 0}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3.5">
                  <p className="text-xs text-muted-foreground">Vai trò</p>
                  <p className="mt-1 text-base font-medium text-foreground">
                    {isAdmin ? "Quản trị CTV" : "Khách hàng"}
                  </p>
                </div>
              </div>
            </Card>

            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            {/* Update Profile Card */}
            <Card className="rounded-xl border border-border bg-card py-0 ring-0">
              <CardHeader className="border-b border-border p-5">
                <CardTitle className="flex items-center gap-2 text-base font-medium">
                  <User
                    className="size-4 text-muted-foreground"
                    strokeWidth={1.5}
                  />
                  <span>Thông tin cá nhân</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  Cập nhật tên hiển thị gắn với tài khoản và đơn hàng của bạn.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-5">
                <form
                  onSubmit={handleUpdateProfile}
                  noValidate
                  className="space-y-4"
                >
                  {profileError && (
                    <Alert variant="destructive">
                      <AlertCircle className="size-4" strokeWidth={1.5} />
                      <AlertTitle>Không thể cập nhật hồ sơ</AlertTitle>
                      <AlertDescription>{profileError}</AlertDescription>
                    </Alert>
                  )}

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="profile-email">Email tài khoản</Label>
                      <Input
                        id="profile-email"
                        type="email"
                        value={user.email}
                        disabled
                        className="h-10 font-mono text-sm"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="profile-full-name">Họ và tên</Label>
                      <Input
                        ref={nameRef}
                        id="profile-full-name"
                        name="full_name"
                        type="text"
                        autoComplete="name"
                        required
                        minLength={2}
                        maxLength={80}
                        value={fullName}
                        aria-invalid={Boolean(profileError)}
                        onChange={(e) => {
                          setFullName(e.target.value);
                          if (profileError) setProfileError(null);
                        }}
                        className="h-10"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      className="h-10 px-4"
                      disabled={profileSaving}
                    >
                      {profileSaving ? "Đang lưu..." : "Cập nhật hồ sơ"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>

            {/* Change Password Card */}
            <Card className="rounded-xl border border-border bg-card py-0 ring-0">
              <CardHeader className="border-b border-border p-5">
                <CardTitle className="flex items-center gap-2 text-base font-medium">
                  <Lock
                    className="size-4 text-muted-foreground"
                    strokeWidth={1.5}
                  />
                  <span>Đổi mật khẩu</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  Mật khẩu mới yêu cầu tối thiểu 8 ký tự.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-5">
                <form
                  onSubmit={handleChangePassword}
                  noValidate
                  className="space-y-4"
                >
                  {pwdError && (
                    <Alert variant="destructive">
                      <AlertCircle className="size-4" strokeWidth={1.5} />
                      <AlertTitle>Không thể đổi mật khẩu</AlertTitle>
                      <AlertDescription>{pwdError}</AlertDescription>
                    </Alert>
                  )}

                  {pwdSuccess && (
                    <Alert>
                      <CheckCircle2
                        className="size-4 text-positive"
                        strokeWidth={1.5}
                      />
                      <AlertTitle>Đã cập nhật mật khẩu</AlertTitle>
                      <AlertDescription>
                        Mật khẩu mới đã được áp dụng cho những lần đăng nhập tiếp theo.
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="current-password">Mật khẩu hiện tại</Label>
                    <div className="relative">
                      <Input
                        ref={curPwdRef}
                        id="current-password"
                        name="current_password"
                        type={showCurrent ? "text" : "password"}
                        autoComplete="current-password"
                        required
                        value={currentPassword}
                        onChange={(e) => {
                          setCurrentPassword(e.target.value);
                          if (pwdError) setPwdError(null);
                        }}
                        className="h-10 pr-10"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-pressed={showCurrent}
                        aria-label={showCurrent ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                        onClick={() => setShowCurrent((v) => !v)}
                        className="absolute top-0.5 right-0.5 size-9 text-muted-foreground"
                      >
                        {showCurrent ? (
                          <EyeOff className="size-4" strokeWidth={1.5} />
                        ) : (
                          <Eye className="size-4" strokeWidth={1.5} />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="new-password">Mật khẩu mới</Label>
                      <div className="relative">
                        <Input
                          ref={newPwdRef}
                          id="new-password"
                          name="new_password"
                          type={showNew ? "text" : "password"}
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={newPassword}
                          onChange={(e) => {
                            setNewPassword(e.target.value);
                            if (pwdError) setPwdError(null);
                          }}
                          className="h-10 pr-10"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-pressed={showNew}
                          aria-label={showNew ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                          onClick={() => setShowNew((v) => !v)}
                          className="absolute top-0.5 right-0.5 size-9 text-muted-foreground"
                        >
                          {showNew ? (
                            <EyeOff className="size-4" strokeWidth={1.5} />
                          ) : (
                            <Eye className="size-4" strokeWidth={1.5} />
                          )}
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="confirm-password">
                        Xác nhận mật khẩu mới
                      </Label>
                      <div className="relative">
                        <Input
                          ref={confirmPwdRef}
                          id="confirm-password"
                          name="confirm_password"
                          type={showConfirm ? "text" : "password"}
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={confirmPassword}
                          onChange={(e) => {
                            setConfirmPassword(e.target.value);
                            if (pwdError) setPwdError(null);
                          }}
                          className="h-10 pr-10"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-pressed={showConfirm}
                          aria-label={showConfirm ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                          onClick={() => setShowConfirm((v) => !v)}
                          className="absolute top-0.5 right-0.5 size-9 text-muted-foreground"
                        >
                          {showConfirm ? (
                            <EyeOff className="size-4" strokeWidth={1.5} />
                          ) : (
                            <Eye className="size-4" strokeWidth={1.5} />
                          )}
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      className="h-10 px-4"
                      disabled={pwdSaving}
                    >
                      {pwdSaving ? "Đang đổi mật khẩu..." : "Cập nhật mật khẩu"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
