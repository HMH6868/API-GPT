"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, Check, RefreshCw, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusIndicator } from "@/components/status-badge";
import {
  ApiError,
  getAdminProducts,
  updateAdminProductPrice,
} from "@/lib/api";
import {
  formatMillions,
  formatPercent,
  formatVnd,
  translateErrorReason,
} from "@/lib/format";
import type { AdminProduct } from "@/lib/types";

export default function AdminPricingPage() {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  async function loadProducts() {
    setLoading(true);
    setError(null);
    try {
      const list = await getAdminProducts();
      setProducts(list);
      const nextDrafts: Record<string, string> = {};
      for (const p of list) {
        const pid = p.product_id || p.id;
        nextDrafts[pid] = String(p.custom_retail_vnd ?? p.retail_vnd);
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể tải danh mục giá bán đại lý."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await loadProducts();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSavePrice(product: AdminProduct) {
    const pid = product.product_id || product.id;
    const raw = (drafts[pid] ?? "").replace(/[^\d]/g, "");
    const value = Number.parseInt(raw, 10);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Giá bán lẻ phải là số nguyên dương (VND).");
      return;
    }

    setSavingId(pid);
    try {
      const updated = await updateAdminProductPrice(pid, value);
      setProducts((prev) =>
        prev.map((item) => ((item.product_id || item.id) === pid ? updated : item))
      );
      setDrafts((prev) => ({
        ...prev,
        [pid]: String(updated.retail_vnd),
      }));
      toast.success(`Đã cập nhật giá bán lẻ cho ${product.name}`);
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể cập nhật giá bán lẻ."
      );
    } finally {
      setSavingId(null);
    }
  }

  async function handleResetPrice(product: AdminProduct) {
    const pid = product.product_id || product.id;
    setSavingId(pid);
    try {
      const updated = await updateAdminProductPrice(pid, null);
      setProducts((prev) =>
        prev.map((item) => ((item.product_id || item.id) === pid ? updated : item))
      );
      setDrafts((prev) => ({
        ...prev,
        [pid]: String(updated.retail_vnd),
      }));
      toast.success(`Đã khôi phục giá bán gợi ý cho ${product.name}`);
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? translateErrorReason(err.reason, err.message)
          : "Không thể khôi phục giá mặc định."
      );
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-medium tracking-tight text-foreground">
            Giá bán và danh mục gói khóa
          </h1>
          <p className="text-sm text-muted-foreground">
            Theo dõi giá nhập CTV từ InfinityAPI, thiết lập giá bán lẻ riêng cho cửa hàng và kiểm tra biên lợi nhuận.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-2"
          disabled={loading}
          onClick={() => void loadProducts()}
        >
          <RefreshCw className="size-4 text-muted-foreground" strokeWidth={1.5} />
          <span>Làm mới danh mục</span>
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" strokeWidth={1.5} />
          <AlertTitle>Không tải được danh mục</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <Card className="p-6 space-y-3 rounded-xl border border-border ring-0">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </Card>
      ) : (
        <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 ring-0">
          <Table aria-label="Bảng quản trị giá bán lẻ và giá nhập">
            <TableHeader>
              <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                <TableHead className="px-4">Gói khóa</TableHead>
                <TableHead className="px-4">Trạng thái</TableHead>
                <TableHead className="px-4 text-right">Tồn kho</TableHead>
                <TableHead className="px-4 text-right">Giá nhập CTV</TableHead>
                <TableHead className="px-4 text-right">Giá gợi ý NCC</TableHead>
                <TableHead className="px-4">Giá bán cửa hàng (VND)</TableHead>
                <TableHead className="px-4 text-right">Biên lợi nhuận</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((p) => {
                const pid = p.product_id || p.id;
                const draftVal = drafts[pid] ?? String(p.retail_vnd);
                const parsedDraft = Number.parseInt(
                  draftVal.replace(/[^\d]/g, ""),
                  10
                );
                const previewRetail = Number.isFinite(parsedDraft)
                  ? parsedDraft
                  : p.retail_vnd;
                const previewMargin = previewRetail - p.wholesale_vnd;
                const previewMarginPct =
                  previewRetail > 0 ? (previewMargin / previewRetail) * 100 : 0;
                const isDirty = previewRetail !== p.retail_vnd;
                const isSaving = savingId === pid;
                const purchasable = p.enabled && p.available && p.stock > 0;

                return (
                  <TableRow key={pid}>
                    <TableCell className="px-4">
                      <div className="font-medium text-foreground">{p.name}</div>
                      <div className="font-mono text-xs tabular-nums text-muted-foreground">
                        {pid} · {formatMillions(p.millions)} · {p.validity_days} ngày
                      </div>
                    </TableCell>
                    <TableCell className="px-4">
                      <div className="flex flex-col gap-1">
                        <StatusIndicator
                          label={
                            !p.enabled
                              ? "Đang tắt (enabled=false)"
                              : !p.available || p.stock <= 0
                              ? "Hết hàng"
                              : "Đang mở bán"
                          }
                          tone={purchasable ? "positive" : "neutral"}
                        />
                      </div>
                    </TableCell>
                    <TableCell className="px-4 text-right font-mono text-sm tabular-nums">
                      {p.stock}
                    </TableCell>
                    <TableCell className="px-4 text-right font-mono text-sm tabular-nums text-foreground">
                      {formatVnd(p.wholesale_vnd)}
                    </TableCell>
                    <TableCell className="px-4 text-right font-mono text-sm tabular-nums text-muted-foreground">
                      {formatVnd(p.supplier_retail_vnd)}
                    </TableCell>
                    <TableCell className="px-4">
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="text"
                          inputMode="numeric"
                          aria-label={`Giá bán lẻ VND cho ${p.name}`}
                          value={draftVal}
                          disabled={isSaving}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/[^\d]/g, "");
                            setDrafts((prev) => ({ ...prev, [pid]: digits }));
                          }}
                          className="h-9 w-32 font-mono text-sm tabular-nums text-right"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant={isDirty ? "default" : "outline"}
                          className="h-9 gap-1 px-2.5"
                          disabled={isSaving || !isDirty}
                          onClick={() => void handleSavePrice(p)}
                        >
                          <Check className="size-3.5" strokeWidth={1.5} />
                          <span>Lưu</span>
                        </Button>
                        {p.custom_retail_vnd != null && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-9 text-muted-foreground hover:text-foreground"
                            title="Khôi phục giá bán gợi ý từ nhà cung cấp"
                            aria-label={`Khôi phục giá mặc định cho ${p.name}`}
                            disabled={isSaving}
                            onClick={() => void handleResetPrice(p)}
                          >
                            <RotateCcw className="size-3.5" strokeWidth={1.5} />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="px-4 text-right font-mono tabular-nums">
                      <div
                        className={cn(
                          "text-sm font-medium",
                          previewMargin >= 0 ? "text-positive" : "text-destructive"
                        )}
                      >
                        {formatVnd(previewMargin)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {formatPercent(previewMarginPct)}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
