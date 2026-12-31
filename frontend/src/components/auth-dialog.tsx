"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Eye, EyeOff, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { BrandMark } from "@/components/brand-logo";
import { ApiError, login, register } from "@/lib/api";
import { translateErrorReason } from "@/lib/format";
import type { HealthResponse, UserPublic } from "@/lib/types";

export interface AuthFormProps {
  defaultTab?: "login" | "register";
  idPrefix?: string;
  health: HealthResponse | null;
  refreshUser: () => Promise<UserPublic | null>;
  onSuccess?: (user: UserPublic) => void;
  framed?: boolean;
}

export function AuthForm({
  defaultTab = "login",
  idPrefix = "auth",
  health,
  refreshUser,
  onSuccess,
  framed = false,
}: AuthFormProps) {
  const [tab, setTab] = useState<string>(defaultTab);

  // Login state
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [loginErrors, setLoginErrors] = useState<{
    email?: string;
    password?: string;
    form?: string;
  }>({});
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const loginEmailRef = useRef<HTMLInputElement>(null);
  const loginPwdRef = useRef<HTMLInputElement>(null);

  // Register state
  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [showRegPwd, setShowRegPwd] = useState(false);
  const [regErrors, setRegErrors] = useState<{
    full_name?: string;
    email?: string;
    password?: string;
    form?: string;
  }>({});
  const [regSubmitting, setRegSubmitting] = useState(false);
  const regNameRef = useRef<HTMLInputElement>(null);
  const regEmailRef = useRef<HTMLInputElement>(null);
  const regPwdRef = useRef<HTMLInputElement>(null);

  function validateEmailValue(email: string): string | undefined {
    const trimmed = email.trim();
    if (!trimmed) return "Nhập địa chỉ email của bạn.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return "Nhập đúng định dạng email, ví dụ ten@mien.com.";
    }
    return undefined;
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    const emailErr = validateEmailValue(loginEmail);
    const pwdErr = !loginPassword ? "Nhập mật khẩu tài khoản." : undefined;

    if (emailErr || pwdErr) {
      setLoginErrors({ email: emailErr, password: pwdErr });
      if (emailErr) loginEmailRef.current?.focus();
      else loginPwdRef.current?.focus();
      return;
    }

    setLoginSubmitting(true);
    setLoginErrors({});
    try {
      const u = await login({
        email: loginEmail.trim(),
        password: loginPassword,
      });
      await refreshUser();
      toast.success("Đăng nhập thành công");
      onSuccess?.(u);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể đăng nhập. Kiểm tra lại thông tin tài khoản.";
      setLoginErrors({ form: msg });
    } finally {
      setLoginSubmitting(false);
    }
  }

  async function handleRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    const nameErr =
      regName.trim().length < 2
        ? "Nhập họ tên tối thiểu 2 ký tự."
        : undefined;
    const emailErr = validateEmailValue(regEmail);
    const pwdErr =
      regPassword.length < 8
        ? "Mật khẩu cần tối thiểu 8 ký tự."
        : undefined;

    if (nameErr || emailErr || pwdErr) {
      setRegErrors({ full_name: nameErr, email: emailErr, password: pwdErr });
      if (nameErr) regNameRef.current?.focus();
      else if (emailErr) regEmailRef.current?.focus();
      else regPwdRef.current?.focus();
      return;
    }

    setRegSubmitting(true);
    setRegErrors({});
    try {
      const u = await register({
        full_name: regName.trim(),
        email: regEmail.trim(),
        password: regPassword,
      });
      await refreshUser();
      toast.success("Tạo tài khoản thành công");
      onSuccess?.(u);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể đăng ký tài khoản.";
      setRegErrors({ form: msg });
    } finally {
      setRegSubmitting(false);
    }
  }

  function fillSandboxAccount(email: string, password: string) {
    setTab("login");
    setLoginEmail(email);
    setLoginPassword(password);
    setLoginErrors({});
  }

  const loginEmailId = `${idPrefix}-login-email`;
  const loginEmailErrId = `${idPrefix}-login-email-error`;
  const loginPwdId = `${idPrefix}-login-password`;
  const loginPwdErrId = `${idPrefix}-login-password-error`;

  const regNameId = `${idPrefix}-reg-name`;
  const regNameErrId = `${idPrefix}-reg-name-error`;
  const regEmailId = `${idPrefix}-reg-email`;
  const regEmailErrId = `${idPrefix}-reg-email-error`;
  const regPwdId = `${idPrefix}-reg-password`;
  const regPwdHintId = `${idPrefix}-reg-password-hint`;
  const regPwdErrId = `${idPrefix}-reg-password-error`;

  const tabsBody = (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(String(v ?? "login"))}
      className="gap-0"
    >
      <div className={framed ? "border-b border-border p-5 pb-4" : "pb-4"}>
        <TabsList className="grid w-full grid-cols-2 h-10 p-1">
          <TabsTrigger value="login">Đăng nhập</TabsTrigger>
          <TabsTrigger value="register">Đăng ký</TabsTrigger>
        </TabsList>
      </div>

      <div className={framed ? "p-5 sm:p-6" : ""}>
        <TabsContent value="login" className="mt-0">
          <form
            onSubmit={handleLoginSubmit}
            noValidate
            aria-label="Biểu mẫu đăng nhập"
            className="space-y-4"
          >
            {loginErrors.form && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" strokeWidth={1.5} />
                <AlertTitle>Đăng nhập không thành công</AlertTitle>
                <AlertDescription>{loginErrors.form}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label htmlFor={loginEmailId}>Email</Label>
              <Input
                ref={loginEmailRef}
                id={loginEmailId}
                name="email"
                type="email"
                autoComplete="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={loginEmail}
                aria-invalid={Boolean(loginErrors.email)}
                aria-describedby={
                  loginErrors.email ? loginEmailErrId : undefined
                }
                onChange={(e) => {
                  setLoginEmail(e.target.value);
                  if (loginErrors.email) {
                    setLoginErrors((p) => ({ ...p, email: undefined }));
                  }
                }}
                onBlur={() => {
                  if (loginEmail) {
                    setLoginErrors((p) => ({
                      ...p,
                      email: validateEmailValue(loginEmail),
                    }));
                  }
                }}
                className="h-11"
              />
              {loginErrors.email && (
                <p
                  id={loginEmailErrId}
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {loginErrors.email}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={loginPwdId}>Mật khẩu</Label>
              <div className="relative">
                <Input
                  ref={loginPwdRef}
                  id={loginPwdId}
                  name="password"
                  type={showLoginPwd ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={loginPassword}
                  aria-invalid={Boolean(loginErrors.password)}
                  aria-describedby={
                    loginErrors.password ? loginPwdErrId : undefined
                  }
                  onChange={(e) => {
                    setLoginPassword(e.target.value);
                    if (loginErrors.password) {
                      setLoginErrors((p) => ({ ...p, password: undefined }));
                    }
                  }}
                  className="h-11 pr-11"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-pressed={showLoginPwd}
                  aria-label={showLoginPwd ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  onClick={() => setShowLoginPwd((v) => !v)}
                  className="absolute top-1 right-1 size-9 text-muted-foreground"
                >
                  {showLoginPwd ? (
                    <EyeOff className="size-4" strokeWidth={1.5} />
                  ) : (
                    <Eye className="size-4" strokeWidth={1.5} />
                  )}
                </Button>
              </div>
              {loginErrors.password && (
                <p
                  id={loginPwdErrId}
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {loginErrors.password}
                </p>
              )}
            </div>

            <Button
              type="submit"
              className="h-11 w-full"
              disabled={loginSubmitting}
            >
              {loginSubmitting ? "Đang xác thực..." : "Đăng nhập"}
            </Button>
          </form>
        </TabsContent>

        <TabsContent value="register" className="mt-0">
          <form
            onSubmit={handleRegisterSubmit}
            noValidate
            aria-label="Biểu mẫu đăng ký"
            className="space-y-4"
          >
            {regErrors.form && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" strokeWidth={1.5} />
                <AlertTitle>Không thể đăng ký</AlertTitle>
                <AlertDescription>{regErrors.form}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label htmlFor={regNameId}>Họ và tên</Label>
              <Input
                ref={regNameRef}
                id={regNameId}
                name="full_name"
                type="text"
                autoComplete="name"
                required
                value={regName}
                aria-invalid={Boolean(regErrors.full_name)}
                aria-describedby={
                  regErrors.full_name ? regNameErrId : undefined
                }
                onChange={(e) => {
                  setRegName(e.target.value);
                  if (regErrors.full_name) {
                    setRegErrors((p) => ({ ...p, full_name: undefined }));
                  }
                }}
                className="h-11"
              />
              {regErrors.full_name && (
                <p
                  id={regNameErrId}
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {regErrors.full_name}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={regEmailId}>Email</Label>
              <Input
                ref={regEmailRef}
                id={regEmailId}
                name="email"
                type="email"
                autoComplete="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={regEmail}
                aria-invalid={Boolean(regErrors.email)}
                aria-describedby={regErrors.email ? regEmailErrId : undefined}
                onChange={(e) => {
                  setRegEmail(e.target.value);
                  if (regErrors.email) {
                    setRegErrors((p) => ({ ...p, email: undefined }));
                  }
                }}
                onBlur={() => {
                  if (regEmail) {
                    setRegErrors((p) => ({
                      ...p,
                      email: validateEmailValue(regEmail),
                    }));
                  }
                }}
                className="h-11"
              />
              {regErrors.email && (
                <p
                  id={regEmailErrId}
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {regErrors.email}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={regPwdId}>Mật khẩu</Label>
              <p id={regPwdHintId} className="text-xs text-muted-foreground">
                Tối thiểu 8 ký tự.
              </p>
              <div className="relative">
                <Input
                  ref={regPwdRef}
                  id={regPwdId}
                  name="password"
                  type={showRegPwd ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={regPassword}
                  aria-invalid={Boolean(regErrors.password)}
                  aria-describedby={
                    regErrors.password
                      ? `${regPwdHintId} ${regPwdErrId}`
                      : regPwdHintId
                  }
                  onChange={(e) => {
                    setRegPassword(e.target.value);
                    if (regErrors.password) {
                      setRegErrors((p) => ({ ...p, password: undefined }));
                    }
                  }}
                  className="h-11 pr-11"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-pressed={showRegPwd}
                  aria-label={showRegPwd ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  onClick={() => setShowRegPwd((v) => !v)}
                  className="absolute top-1 right-1 size-9 text-muted-foreground"
                >
                  {showRegPwd ? (
                    <EyeOff className="size-4" strokeWidth={1.5} />
                  ) : (
                    <Eye className="size-4" strokeWidth={1.5} />
                  )}
                </Button>
              </div>
              {regErrors.password && (
                <p
                  id={regPwdErrId}
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {regErrors.password}
                </p>
              )}
            </div>

            <Button
              type="submit"
              className="h-11 w-full"
              disabled={regSubmitting}
            >
              {regSubmitting ? "Đang tạo tài khoản..." : "Tạo tài khoản"}
            </Button>
          </form>
        </TabsContent>
      </div>
    </Tabs>
  );

  const sandboxBlock = health?.mock_mode ? (
    framed ? (
      <Card className="rounded-xl border border-border bg-card py-0 ring-0">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <KeyRound
              className="size-4 text-muted-foreground"
              strokeWidth={1.5}
            />
            <span>Tài khoản thử nghiệm (chế độ sandbox)</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Chỉ hiển thị khi máy chủ chạy với RESELL_MOCK_MODE=true.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2 p-4 pt-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() =>
              fillSandboxAccount("admin@apigpt.local", "Admin123!")
            }
            className="rounded-lg border border-border bg-secondary/40 p-3 text-left transition-colors hover:bg-secondary"
          >
            <p className="text-xs font-medium text-foreground">Quản trị CTV</p>
            <p className="mt-1 font-mono text-xs text-muted-foreground truncate">
              admin@apigpt.local
            </p>
            <p className="font-mono text-xs text-muted-foreground">Admin123!</p>
          </button>

          <button
            type="button"
            onClick={() =>
              fillSandboxAccount("customer@apigpt.local", "Customer123!")
            }
            className="rounded-lg border border-border bg-secondary/40 p-3 text-left transition-colors hover:bg-secondary"
          >
            <p className="text-xs font-medium text-foreground">Khách hàng</p>
            <p className="mt-1 font-mono text-xs text-muted-foreground truncate">
              customer@apigpt.local
            </p>
            <p className="font-mono text-xs text-muted-foreground">
              Customer123!
            </p>
          </button>
        </CardContent>
      </Card>
    ) : (
      <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          <KeyRound
            className="size-3.5 text-muted-foreground"
            strokeWidth={1.5}
          />
          <span>Điền nhanh tài khoản thử nghiệm (sandbox)</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() =>
              fillSandboxAccount("admin@apigpt.local", "Admin123!")
            }
            className="rounded-lg border border-border bg-card p-2.5 text-left transition-colors hover:bg-secondary/60"
          >
            <p className="text-xs font-medium text-foreground">Quản trị CTV</p>
            <p className="mt-0.5 font-mono text-xs text-muted-foreground truncate">
              admin@apigpt.local
            </p>
            <p className="font-mono text-xs text-muted-foreground">Admin123!</p>
          </button>

          <button
            type="button"
            onClick={() =>
              fillSandboxAccount("customer@apigpt.local", "Customer123!")
            }
            className="rounded-lg border border-border bg-card p-2.5 text-left transition-colors hover:bg-secondary/60"
          >
            <p className="text-xs font-medium text-foreground">Khách hàng</p>
            <p className="mt-0.5 font-mono text-xs text-muted-foreground truncate">
              customer@apigpt.local
            </p>
            <p className="font-mono text-xs text-muted-foreground">
              Customer123!
            </p>
          </button>
        </div>
      </div>
    )
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      {framed ? (
        <Card className="rounded-xl border border-border bg-card py-0 ring-0">
          {tabsBody}
        </Card>
      ) : (
        tabsBody
      )}
      {sandboxBlock}
    </div>
  );
}

export interface AuthDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultTab: "login" | "register";
  nextPath: string | null;
  instanceKey: number;
  health: HealthResponse | null;
  refreshUser: () => Promise<UserPublic | null>;
}

export function AuthDialog({
  open,
  onOpenChange,
  defaultTab,
  nextPath,
  instanceKey,
  health,
  refreshUser,
}: AuthDialogProps) {
  const router = useRouter();

  function handleSuccess() {
    onOpenChange(false);
    if (nextPath && nextPath.startsWith("/")) {
      router.push(nextPath);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px] max-h-[90vh] overflow-y-auto p-6">
        <DialogHeader>
          <div className="mb-1 flex justify-center">
            <BrandMark />
          </div>
          <DialogTitle className="sr-only">
            Đăng nhập hoặc đăng ký
          </DialogTitle>
          <DialogDescription className="text-center text-sm text-muted-foreground">
            Đăng nhập để mua gói khóa, lưu lịch sử đơn hàng và truy cập kho khóa cá nhân.
          </DialogDescription>
        </DialogHeader>

        <AuthForm
          key={instanceKey}
          defaultTab={defaultTab}
          idPrefix="dialog-auth"
          health={health}
          refreshUser={refreshUser}
          onSuccess={handleSuccess}
          framed={false}
        />
      </DialogContent>
    </Dialog>
  );
}
