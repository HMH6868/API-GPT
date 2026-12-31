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
import type { DailySeriesPoint } from "@/lib/types";

interface RevenueChartProps {
  data: DailySeriesPoint[];
}

function formatCompactVndAxis(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}k`;
  }
  return String(value);
}

export function RevenueChart({ data }: RevenueChartProps) {
  if (!data || data.length === 0) {
    return (
      <div className="flex h-[300px] items-center justify-center text-sm text-muted-foreground">
        Chưa có dữ liệu doanh thu theo ngày.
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
      aria-label="Biểu đồ doanh thu bán lẻ và chi phí nhập theo ngày"
      className="h-[310px] w-full"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
          barGap={4}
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
            width={52}
            tickFormatter={formatCompactVndAxis}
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
              const row = payload[0].payload as DailySeriesPoint;
              return (
                <div className="rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
                  <p className="mb-2 font-mono font-medium text-foreground">
                    {row.date} · {row.orders_count} đơn
                  </p>
                  <div className="space-y-1 font-mono tabular-nums">
                    <div className="flex items-center justify-between gap-6">
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span className="size-2 rounded-full bg-[var(--chart-1)]" />
                        Doanh thu
                      </span>
                      <span className="text-foreground">
                        {formatVnd(row.revenue_vnd)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-6">
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span className="size-2 rounded-full bg-[var(--chart-2)]" />
                        Chi phí nhập
                      </span>
                      <span className="text-foreground">
                        {formatVnd(row.cost_vnd)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-6 border-t border-border pt-1">
                      <span className="text-muted-foreground">Lợi nhuận</span>
                      <span className="text-positive font-medium">
                        {formatVnd(row.profit_vnd)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            }}
          />
          <Bar
            dataKey="revenue_vnd"
            name="Doanh thu bán lẻ"
            fill="var(--chart-1)"
            radius={[4, 4, 0, 0]}
            maxBarSize={28}
          />
          <Bar
            dataKey="cost_vnd"
            name="Chi phí nhập"
            fill="var(--chart-2)"
            radius={[4, 4, 0, 0]}
            maxBarSize={28}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
