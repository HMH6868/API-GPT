"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Check,
  Clock,
  Copy,
  KeyRound,
  ShieldCheck,
  ShoppingBag,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AppShell } from "@/components/app-shell";
import { QuickstartTabs } from "@/components/quickstart-tabs";
import { useApp } from "@/components/providers";

export default function DocsPage() {
  const { health } = useApp();
  const [copiedUrl, setCopiedUrl] = useState(false);

  const gptBaseUrl = health?.gpt_base_url || "https://api.infinityapi.pro/v1";

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(gptBaseUrl);
      setCopiedUrl(true);
      toast.success("Đã sao chép Base URL");
      window.setTimeout(() => setCopiedUrl(false), 1600);
    } catch {
      toast.error("Không thể sao chép Base URL.");
    }
  }

  return (
    <AppShell
      title="Hướng dẫn kết nối"
      subtitle="Cấu hình điểm cuối chuẩn OpenAI và quy tắc kích hoạt thời hạn khóa"
      actions={
        <Link
          href="/shop"
          className={cn(
            buttonVariants({ variant: "default", size: "sm" }),
            "h-9 gap-1.5 px-3"
          )}
        >
          <ShoppingBag className="size-4" strokeWidth={1.5} />
          <span className="hidden sm:inline">Mua gói khóa</span>
        </Link>
      }
    >
      <div className="w-full space-y-5">
        <Card className="rounded-xl border border-border bg-card py-0 ring-0">
          <CardHeader className="border-b border-border p-5">
            <CardTitle className="text-base font-medium">
              Thông số kết nối chuẩn OpenAI
            </CardTitle>
            <CardDescription className="text-xs">
              Dùng trực tiếp với SDK OpenAI chính thức trên Python, Node.js, cURL hoặc mọi công cụ tương thích chuẩn Chat Completions.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-secondary/40 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <p className="text-xs text-muted-foreground">Base URL</p>
                <code className="font-mono text-sm text-primary break-all">
                  {gptBaseUrl}
                </code>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 shrink-0"
                onClick={() => void handleCopyUrl()}
              >
                {copiedUrl ? (
                  <>
                    <Check className="size-4 text-positive" strokeWidth={1.5} />
                    <span>Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-4 text-muted-foreground" strokeWidth={1.5} />
                    <span>Sao chép URL</span>
                  </>
                )}
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-secondary/20 p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <Clock className="size-4 text-primary" strokeWidth={1.5} />
                  <span>Thời hạn sử dụng</span>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  Hạn 30 ngày hoặc 90 ngày chỉ bắt đầu đếm từ lần gọi API thành công đầu tiên, không tính từ thời điểm thanh toán.
                </p>
              </div>

              <div className="rounded-lg border border-border bg-secondary/20 p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <KeyRound className="size-4 text-primary" strokeWidth={1.5} />
                  <span>Xác thực Bearer</span>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  Truyền khóa qua header{" "}
                  <code className="font-mono text-foreground">
                    Authorization: Bearer &lt;API_KEY&gt;
                  </code>{" "}
                  trong mỗi yêu cầu.
                </p>
              </div>

              <div className="rounded-lg border border-border bg-secondary/20 p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <ShieldCheck className="size-4 text-primary" strokeWidth={1.5} />
                  <span>Bảo vệ khóa API</span>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  Đặt khóa trong biến môi trường phía máy chủ, không nhúng trực tiếp vào mã nguồn trình duyệt hoặc kho lưu trữ công khai.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="deferred-section space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-medium text-foreground">
              Mã mẫu tích hợp nhanh
            </h2>
            <Link
              href="/keys"
              className="text-xs font-medium text-primary hover:underline underline-offset-4"
            >
              Mở khóa API của tôi
            </Link>
          </div>
          <QuickstartTabs baseUrl={gptBaseUrl} />
        </div>
      </div>
    </AppShell>
  );
}
