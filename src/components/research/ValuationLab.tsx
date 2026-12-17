"use client";

import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/facts";
import { dcf, dcfPerShare, type DcfAssumptions, type ValuationInputs } from "@/lib/finance/valuation";

const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const usd = (x: number) => `$${x.toFixed(2)}`;
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;

function Slider({ label, value, min, max, step, onChange, hint }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <label className="block">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-ink-700">{label}</span>
        <span className="num font-semibold">{pct(value)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1.5 w-full accent-[#2563eb]"
        aria-label={label}
      />
      {hint && <p className="mt-0.5 text-[11px] text-ink-500">{hint}</p>}
    </label>
  );
}

/**
 * A what-if DCF calculator. It starts from the reported free cash flow, cash,
 * debt and share count in the fact ledger; the reader moves the assumptions.
 * Nothing here feeds the written note, which only reports the reverse DCF.
 */
export function ValuationLab({ v, onCite }: { v: ValuationInputs; onCite: (id: string) => void }) {
  // Start where the market is: at the implied growth the gap to price is zero,
  // so the reader sees what changes when they disagree with the market.
  const start = v.impliedGrowth !== undefined ? Math.round(v.impliedGrowth * 1000) / 1000 : v.suggestedGrowth;
  const [growth, setGrowth] = useState(start);
  const [discountRate, setDiscount] = useState(v.assumptions.discountRate);
  const [terminalGrowth, setTerminal] = useState(v.assumptions.terminalGrowth);
  const years = v.assumptions.years;
  const a: DcfAssumptions = { growth, discountRate, terminalGrowth, years };
  const result = useMemo(() => dcf(v.fcf, a), [v.fcf, growth, discountRate, terminalGrowth, years]); // eslint-disable-line react-hooks/exhaustive-deps
  const perShare = dcfPerShare(v.fcf, v.netCash, v.shares, a);
  const gap = perShare !== undefined ? perShare / v.price - 1 : undefined;

  const growths = [-0.04, -0.02, 0, 0.02, 0.04].map((d) => Math.round((growth + d) * 1000) / 1000);
  const rates = [-0.01, 0, 0.01].map((d) => Math.round((discountRate + d) * 1000) / 1000);

  const Cite = ({ id }: { id?: string }) =>
    id ? (
      <button className="cite" onClick={() => onCite(id)}>
        {id}
      </button>
    ) : null;

  if (v.fcf <= 0) {
    return (
      <div className="card p-5">
        <p className="label">Valuation lab</p>
        <p className="mt-3 text-sm text-ink-700">
          Free cash flow for FY{v.fy} was {formatMoney(v.fcf)} <Cite id={v.factIds.fcf} />, so a cash flow model would value the business below zero. A DCF only makes sense once free cash flow is positive.
        </p>
      </div>
    );
  }

  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="label">Valuation lab · discounted cash flow</p>
        <p className="text-xs text-ink-500">A what-if tool. Move the assumptions; the note does not use these results.</p>
      </div>

      <div className="mt-4 grid gap-6 md:grid-cols-[1fr_1.2fr]">
        <div className="space-y-4">
          <Slider label={`FCF growth, years 1 to ${years}`} value={growth} min={-0.1} max={0.4} step={0.005} onChange={setGrowth} hint={v.impliedGrowth !== undefined ? `The price implies ${pct(v.impliedGrowth)} a year` : undefined} />
          <Slider label="Discount rate" value={discountRate} min={0.05} max={0.15} step={0.0025} onChange={(x) => setDiscount(Math.max(x, terminalGrowth + 0.01))} />
          <Slider label="Terminal growth" value={terminalGrowth} min={0} max={0.04} step={0.0025} onChange={(x) => setTerminal(Math.min(x, discountRate - 0.01))} />
          <div className="flex flex-wrap gap-2 pt-1 text-xs">
            {v.impliedGrowth !== undefined && (
              <button onClick={() => setGrowth(Math.round(v.impliedGrowth! * 1000) / 1000)} className="rounded-md border border-ink-300 px-2 py-1 hover:bg-ink-100">
                Market-implied growth
              </button>
            )}
            <button onClick={() => setGrowth(v.suggestedGrowth)} className="rounded-md border border-ink-300 px-2 py-1 hover:bg-ink-100">
              Past revenue growth ({pct(v.suggestedGrowth)})
            </button>
            <button
              onClick={() => {
                setGrowth(start);
                setDiscount(v.assumptions.discountRate);
                setTerminal(v.assumptions.terminalGrowth);
              }}
              className="rounded-md border border-ink-300 px-2 py-1 hover:bg-ink-100"
            >
              Reset
            </button>
          </div>
          <dl className="space-y-1 border-t border-ink-100 pt-3 text-xs text-ink-700">
            <div className="flex justify-between"><dt>Free cash flow FY{v.fy}</dt><dd className="num">{formatMoney(v.fcf)} <Cite id={v.factIds.fcf} /></dd></div>
            <div className="flex justify-between"><dt>Net cash</dt><dd className="num">{formatMoney(v.netCash)} <Cite id={v.factIds.netCash} /></dd></div>
            <div className="flex justify-between"><dt>Shares outstanding</dt><dd className="num">{(v.shares / 1e6).toFixed(1)}M <Cite id={v.factIds.shares} /></dd></div>
            <div className="flex justify-between"><dt>Last close ({v.priceDate})</dt><dd className="num">{usd(v.price)} <Cite id={v.factIds.price} /></dd></div>
            <div className="flex justify-between"><dt>Enterprise value</dt><dd className="num">{formatMoney(v.enterpriseValue)} <Cite id={v.factIds.enterpriseValue} /></dd></div>
          </dl>
        </div>

        <div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-ink-100 p-4">
              <p className="label">Value per share</p>
              <p className="num mt-1 text-2xl font-semibold">{perShare !== undefined ? usd(perShare) : "n/a"}</p>
              <p className="text-xs text-ink-500">vs {usd(v.price)} last close</p>
            </div>
            <div className={`rounded-lg p-4 ${gap === undefined ? "bg-ink-100" : gap >= 0 ? "bg-emerald-50" : "bg-red-50"}`}>
              <p className="label">Gap to price</p>
              <p className={`num mt-1 text-2xl font-semibold ${gap === undefined ? "" : gap >= 0 ? "text-emerald-700" : "text-red-700"}`}>
                {gap !== undefined ? `${gap >= 0 ? "+" : ""}${pct(gap)}` : "n/a"}
              </p>
              <p className="text-xs text-ink-500">{result ? `${pct(result.terminalShare, 0)} of value from the terminal year` : ""}</p>
            </div>
          </div>

          <p className="label mt-5">Value per share by growth and discount rate</p>
          <div className="mt-2 overflow-x-auto">
            <table className="num w-full text-xs">
              <thead>
                <tr className="text-ink-500">
                  <th className="py-1 pr-2 text-left font-medium">Rate \ growth</th>
                  {growths.map((g) => (
                    <th key={g} className={`px-1 py-1 text-right font-medium ${same(g, growth) ? "text-ink-900" : ""}`}>{pct(g)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rates.map((r) => (
                  <tr key={r}>
                    <td className={`py-1 pr-2 ${same(r, discountRate) ? "font-semibold text-ink-900" : "text-ink-500"}`}>{pct(r, 2)}</td>
                    {growths.map((g) => {
                      const val = r > terminalGrowth ? dcfPerShare(v.fcf, v.netCash, v.shares, { growth: g, discountRate: r, terminalGrowth, years }) : undefined;
                      const up = val !== undefined && val >= v.price;
                      const centre = same(g, growth) && same(r, discountRate);
                      return (
                        <td key={g} className={`px-1 py-1 text-right ${val === undefined ? "text-ink-300" : up ? "text-emerald-700" : "text-red-700"} ${centre ? "rounded bg-ink-100 font-semibold" : ""}`}>
                          {val !== undefined ? usd(val) : "–"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-ink-500">
            Two-stage model on free cash flow: {years} years at the chosen growth, then the terminal rate for ever, discounted at the chosen rate.
            Equity value adds net cash. Green cells are above the last close. This is a sensitivity tool, not a price target or advice.
          </p>
        </div>
      </div>
    </div>
  );
}
