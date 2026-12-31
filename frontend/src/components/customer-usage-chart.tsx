"use client";

import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatShortDate, formatVnd } from "@/lib/format";
import type { CustomerDailySeriesPoint } from "@/lib/types";

interface CustomerUsageChartProps {
  data: CustomerDailySeriesPoint[];
}

export function CustomerUsageChart({ data }: CustomerUsageChartProps) {
  const hasAnyData =
    data.length > 0 &&
    data.some(
      (pt) =>
        pt.millions_tokens > 0 || pt.orders_count > 0 || pt.keys_count > 0
    );

  if (!hasAnyData) {
    return (
      <div className="flex h-[240px] flex-col items-center justify-center rounded-lg border border-dashed border-border bg-secondary/20 text-center px-4">
        <p className="text-sm font-medium text-foreground">Chưa có dữ liệu</p>
        <p className="mt-1 text-xs text-muted-foreground max-w-[260px]">
          Biểu đồ lượng token và số đơn hàng trong 7 ngày gần nhất sẽ hiển thị sau khi bạn phát sinh giao dịch.
        </p>
      </div>
    );
  }

  const chartData = data.map((point) => ({
    ...point,
    shortDate: formatShortDate(point.date),
  }));

  return (
    <div
      role="img"
      aria-label="Biểu đồ lượng token đã mua trong 7 ngày gần nhất"
      className="h-[240px] w-full"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          margin={{ top: 8, right: 8, left: -8, bottom: 0 }}
        >
          <CartesianGrid
            vertical={false}
            stroke="var(--border)"
            strokeDasharray="3 3"
          />
          <XAxis
            dataKey="shortDate"
            axisLine={false}
            tickLine={false}
            tick={{
              fill: "var(--muted-foreground)",
              fontSize: 12,
              fontFamily: "var(--font-mono)",
            }}
            dy={6}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            width={48}
            tickFormatter={(v: number) => `${v}M`}
            tick={{
              fill: "var(--muted-foreground)",
              fontSize: 12,
              fontFamily: "var(--font-mono)",
            }}
          />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.45 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0].payload as CustomerDailySeriesPoint;
              return (
                <div className="rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground shadow-[0_8px_24px_rgba(0,0,0,0.16)]">
                  <p className="mb-1.5 font-mono font-medium text-foreground">
                    {row.date}
                  </p>
                  <div className="space-y-1 font-mono tabular-nums">
                    <div className="flex items-center justify-between gap-5">
                      <span className="text-muted-foreground">Hạn mức token</span>
                      <span className="text-foreground font-medium">
                        {row.millions_tokens}M token
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-5">
                      <span className="text-muted-foreground">Đơn / Khóa</span>
                      <span className="text-foreground">
                        {row.orders_count} đơn · {row.keys_count} khóa
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-5 border-t border-border pt-1">
                      <span className="text-muted-foreground">Chi tiêu</span>
                      <span className="text-primary">
                        {formatVnd(row.spent_vnd)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            }}
          />
          <Bar
            dataKey="millions_tokens"
            name="Triệu token"
            fill="var(--chart-1)"
            radius={[4, 4, 0, 0]}
            maxBarSize={32}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
