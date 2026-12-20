"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatMoney } from "@/lib/facts";
import { Cell } from "recharts";
import type { AnnualRow, PricePoint, QuarterRow } from "@/lib/types";

const AXIS = { fontSize: 11, fill: "#6b7280" };
const GRID = "#e5e7eb";

export function PriceChart({ prices }: { prices: PricePoint[] }) {
  if (!prices.length) return <Empty text="No price data" />;
  const up = prices[prices.length - 1].close >= prices[0].close;
  const color = up ? "#059669" : "#dc2626";
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={prices} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="pg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.18} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis
          dataKey="date"
          tick={AXIS}
          tickFormatter={(d: string) => d.slice(2, 7)}
          minTickGap={40}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={AXIS}
          domain={["auto", "auto"]}
          width={48}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v: number) => `$${v.toFixed(0)}`}
        />
        <Tooltip
          formatter={(v) => [`$${Number(v).toFixed(2)}`, "Close"]}
          labelStyle={{ fontSize: 12 }}
          contentStyle={{ fontSize: 12, borderRadius: 8 }}
        />
        <Area
          type="monotone"
          dataKey="close"
          stroke={color}
          strokeWidth={1.6}
          fill="url(#pg)"
          dot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function IncomeChart({ annual }: { annual: AnnualRow[] }) {
  const data = annual.map((r) => ({
    fy: `FY${r.fy}`,
    Revenue: r.revenue,
    "Net income": r.netIncome,
    "Free cash flow": r.freeCashFlow,
  }));
  if (!data.length) return <Empty text="No statements" />;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="fy" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis
          tick={AXIS}
          width={56}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v: number) => formatMoney(v).replace(".00", "")}
        />
        <Tooltip
          formatter={(v, n) => [formatMoney(Number(v)), n]}
          contentStyle={{ fontSize: 12, borderRadius: 8 }}
        />
        <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
        <Bar dataKey="Revenue" fill="#1f2937" radius={[3, 3, 0, 0]} />
        <Bar dataKey="Net income" fill="#3b82f6" radius={[3, 3, 0, 0]} />
        <Bar dataKey="Free cash flow" fill="#93c5fd" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function MarginChart({ annual }: { annual: AnnualRow[] }) {
  const pct = (a?: number, b?: number) => (a !== undefined && b ? Math.round((a / b) * 1000) / 10 : undefined);
  const data = annual.map((r) => ({
    fy: `FY${r.fy}`,
    Gross: pct(r.grossProfit, r.revenue),
    Operating: pct(r.operatingIncome, r.revenue),
    Net: pct(r.netIncome, r.revenue),
  }));
  if (!data.length) return <Empty text="No statements" />;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="fy" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis tick={AXIS} width={40} axisLine={false} tickLine={false} tickFormatter={(v: number) => `${v}%`} />
        <Tooltip formatter={(v, n) => [`${v}%`, `${n} margin`]} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
        <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
        <Line
          dataKey="Gross"
          stroke="#1f2937"
          strokeWidth={2}
          dot={{ r: 2.5 }}
          connectNulls
          isAnimationActive={false}
        />
        <Line
          dataKey="Operating"
          stroke="#3b82f6"
          strokeWidth={2}
          dot={{ r: 2.5 }}
          connectNulls
          isAnimationActive={false}
        />
        <Line
          dataKey="Net"
          stroke="#10b981"
          strokeWidth={2}
          dot={{ r: 2.5 }}
          connectNulls
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function QuarterChart({ quarters }: { quarters: QuarterRow[] }) {
  if (!quarters.length) return <Empty text="No quarterly data" />;
  const data = quarters.map((q) => ({
    q: q.label.replace(" FY", " ’").replace(/’(\d\d)(\d\d)/, "’$2"),
    Revenue: q.revenue,
    "Net income": q.netIncome,
    revenueDerived: q.derivedItems?.includes("revenue"),
    incomeDerived: q.derivedItems?.includes("netIncome"),
  }));
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="q" tick={AXIS} axisLine={false} tickLine={false} interval={0} />
        <YAxis
          tick={AXIS}
          width={56}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v: number) => formatMoney(v).replace(".00", "")}
        />
        <Tooltip
          formatter={(v, n) => [formatMoney(Number(v)), n]}
          contentStyle={{ fontSize: 12, borderRadius: 8 }}
        />
        <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
        <Bar dataKey="Revenue" fill="#1f2937" radius={[3, 3, 0, 0]}>
          {data.map((d, i) => (
            <Cell key={i} fill={d.revenueDerived ? "#6b7280" : "#1f2937"} />
          ))}
        </Bar>
        <Bar dataKey="Net income" fill="#3b82f6" radius={[3, 3, 0, 0]}>
          {data.map((d, i) => (
            <Cell key={i} fill={d.incomeDerived ? "#93c5fd" : "#3b82f6"} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="grid h-[240px] place-items-center text-sm text-ink-500">{text}</div>;
}
export function ChartSet({ report }: { report: import("@/lib/types").ResearchReport }) {
  const { annual, prices, quarters } = report;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="card p-4">
        <h3 className="label">Annual revenue, net income and cash flow</h3>
        <IncomeChart annual={annual} />
      </div>
      <div className="card p-4">
        <h3 className="label">Annual margins</h3>
        <MarginChart annual={annual} />
      </div>
      {!!quarters.length && (
        <div className="card p-4 md:col-span-2">
          <h3 className="label">Quarterly results · lighter bars are derived</h3>
          <QuarterChart quarters={quarters} />
          <details>
            <summary>Quarterly amounts and derivations</summary>
            {quarters.map((q) => (
              <p className="my-2 text-sm" key={q.end}>
                {q.label} ·{" "}
                {(["revenue", "netIncome"] as const).map((k) => (
                  <span key={k}>
                    {k === "revenue" ? "Revenue" : "Net income"} {q[k] === undefined ? "—" : formatMoney(q[k])}{" "}
                    {q.derivedItems?.includes(k) ? "(derived) " : ""}
                  </span>
                ))}
              </p>
            ))}
          </details>
        </div>
      )}
      {!!prices.length && (
        <div className="card p-4 md:col-span-2">
          <h3 className="label">
            Daily closes · {prices[0].date} to {prices.at(-1)?.date}
          </h3>
          <PriceChart prices={prices} />
          <details>
            <summary>Daily closing prices</summary>
            <div className="max-h-52 overflow-y-auto" tabIndex={0}>
              {prices.map((p) => (
                <p className="font-mono text-xs" key={p.date}>
                  {p.date} · {p.close}
                </p>
              ))}
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
