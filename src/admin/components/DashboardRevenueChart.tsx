import React from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatINR } from "../utils/formatters";

export interface DashboardChartBucket {
  key: string;
  label: string;
  revenue: number;
  orderCount: number;
}

export interface DashboardRevenueChartProps {
  buckets: DashboardChartBucket[];
}

const chartConfig = {
  revenue: {
    label: "Revenue (INR)",
    color: "var(--primary)",
  },
  orderCount: {
    label: "Orders",
    color: "var(--foreground)",
  },
} satisfies ChartConfig;

function formatCompactINR(value: number): string {
  if (value >= 10000000) return `₹${(value / 10000000).toFixed(1)}Cr`;
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${(value / 1000).toFixed(0)}k`;
  return `₹${Math.round(value)}`;
}

/**
 * Lazy-loaded Recharts revenue and order volume chart for the Admin Dashboard.
 */
export default function DashboardRevenueChart({
  buckets,
}: DashboardRevenueChartProps) {
  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto h-[280px] w-full"
    >
      <ComposedChart
        data={buckets}
        margin={{ top: 12, right: 12, left: 4, bottom: 4 }}
      >
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={24}
        />
        <YAxis
          yAxisId="revenue"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={64}
          tickFormatter={(val) => formatCompactINR(Number(val) || 0)}
        />
        <YAxis
          yAxisId="orders"
          orientation="right"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={36}
          allowDecimals={false}
        />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.4 }}
          content={
            <ChartTooltipContent
              formatter={(value, name) => {
                const numericValue = Number(value) || 0;
                const isRevenue = name === "revenue" || name === "Revenue (INR)";
                return (
                  <div className="flex w-full items-center justify-between gap-4">
                    <span className="text-muted-foreground">
                      {isRevenue ? "Revenue" : "Orders"}
                    </span>
                    <span className="font-mono font-medium tabular-nums text-foreground">
                      {isRevenue ? formatINR(numericValue) : numericValue.toLocaleString()}
                    </span>
                  </div>
                );
              }}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar
          yAxisId="revenue"
          dataKey="revenue"
          fill="var(--color-revenue)"
          fillOpacity={0.85}
          radius={[4, 4, 0, 0]}
          maxBarSize={36}
        />
        <Line
          yAxisId="orders"
          type="monotone"
          dataKey="orderCount"
          stroke="var(--color-orderCount)"
          strokeWidth={2}
          dot={{ r: 3, fill: "var(--color-orderCount)", strokeWidth: 0 }}
          activeDot={{ r: 5 }}
        />
      </ComposedChart>
    </ChartContainer>
  );
}
