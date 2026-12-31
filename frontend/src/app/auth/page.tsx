"use client";

import React, { Suspense, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { SiteHeader } from "@/components/site-header";
import { useApp } from "@/components/providers";
import { ApiError, login, register } from "@/lib/api";
import { translateErrorReason } from "@/lib/format";

function AuthFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") || "/";
  const { health, refreshUser } = useApp();

  const [tab, setTab] = useState<string>("login");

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
      if (u.role === "admin" && nextPath === "/") {
        router.push("/admin");
      } else {
        router.push(nextPath.startsWith("/") ? nextPath : "/");
      }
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
      await register({
        full_name: regName.trim(),
        email: regEmail.trim(),
        password: regPassword,
      });
      await refreshUser();
      toast.success("Tạo tài khoản thành công");
      router.push(nextPath.startsWith("/") ? nextPath : "/");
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

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-4 py-12 sm:py-16">
      <div className="space-y-1">
        <h1 className="text-2xl font-medium tracking-tight text-foreground">
          Tài khoản API-GPT
        </h1>
        <p className="text-sm text-muted-foreground">
          Đăng nhập để mua gói khóa, lưu lịch sử đơn hàng và truy cập kho khóa cá nhân.
        </p>
      </div>

      <Card className="rounded-xl border border-border bg-card py-0 ring-0">
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(String(v ?? "login"))}
          className="gap-0"
        >
          <CardHeader className="border-b border-border p-5 pb-4">
            <TabsList className="grid w-full grid-cols-2 h-9">
              <TabsTrigger value="login">Đăng nhập</TabsTrigger>
              <TabsTrigger value="register">Đăng ký</TabsTrigger>
            </TabsList>
          </CardHeader>

          <CardContent className="p-5 sm:p-6">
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
                  <Label htmlFor="login-email">Email</Label>
                  <Input
                    ref={loginEmailRef}
                    id="login-email"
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
                      loginErrors.email ? "login-email-error" : undefined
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
                      id="login-email-error"
                      role="alert"
                      className="text-xs text-destructive"
                    >
                      {loginErrors.email}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="login-password">Mật khẩu</Label>
                  <div className="relative">
                    <Input
                      ref={loginPwdRef}
                      id="login-password"
                      name="password"
                      type={showLoginPwd ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      value={loginPassword}
                      aria-invalid={Boolean(loginErrors.password)}
                      aria-describedby={
                        loginErrors.password ? "login-password-error" : undefined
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
                      id="login-password-error"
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
                  <Label htmlFor="reg-name">Họ và tên</Label>
                  <Input
                    ref={regNameRef}
                    id="reg-name"
                    name="full_name"
                    type="text"
                    autoComplete="name"
                    required
                    value={regName}
                    aria-invalid={Boolean(regErrors.full_name)}
                    aria-describedby={
                      regErrors.full_name ? "reg-name-error" : undefined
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
                      id="reg-name-error"
                      role="alert"
                      className="text-xs text-destructive"
                    >
                      {regErrors.full_name}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="reg-email">Email</Label>
                  <Input
                    ref={regEmailRef}
                    id="reg-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={regEmail}
                    aria-invalid={Boolean(regErrors.email)}
                    aria-describedby={
                      regErrors.email ? "reg-email-error" : undefined
                    }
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
                      id="reg-email-error"
                      role="alert"
                      className="text-xs text-destructive"
                    >
                      {regErrors.email}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="reg-password">Mật khẩu</Label>
                  <p id="reg-password-hint" className="text-xs text-muted-foreground">
                    Tối thiểu 8 ký tự.
                  </p>
                  <div className="relative">
                    <Input
                      ref={regPwdRef}
                      id="reg-password"
                      name="password"
                      type={showRegPwd ? "text" : "password"}
                      autoComplete="new-password"
                      minLength={8}
                      required
                      value={regPassword}
                      aria-invalid={Boolean(regErrors.password)}
                      aria-describedby={
                        regErrors.password
                          ? "reg-password-hint reg-password-error"
                          : "reg-password-hint"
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
                      id="reg-password-error"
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
          </CardContent>
        </Tabs>
      </Card>

      {health?.mock_mode && (
        <Card className="rounded-xl border border-border bg-card py-0 ring-0">
          <CardHeader className="p-4 pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <KeyRound className="size-4 text-muted-foreground" strokeWidth={1.5} />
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
              <p className="font-mono text-xs text-muted-foreground">
                Admin123!
              </p>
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
      )}
    </div>
  );
}

export default function AuthPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main id="main-content" className="flex-1">
        <Suspense
          fallback={
            <div className="mx-auto max-w-md px-4 py-16 text-sm text-muted-foreground">
              Đang tải biểu mẫu xác thực...
            </div>
          }
        >
          <AuthFormInner />
        </Suspense>
      </main>
    </div>
  );
}
