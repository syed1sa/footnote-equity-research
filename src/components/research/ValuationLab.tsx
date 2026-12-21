"use client";
import {
  dcf,
  scenarioValue,
  impliedGrowth,
  scenarioGrid,
  type DcfAssumptions,
  type DiscountModel,
} from "@/lib/finance/valuation";
import { type EquityModel, modelBasis, modelNames, EQUITY_RATES } from "@/lib/finance/equity";
import { formatMoney } from "@/lib/facts";
const pct = (x: number) => (x * 100).toFixed(2) + "%";
const perShare = (x?: number) => (x === undefined ? "Unavailable" : "$" + x.toFixed(2));
export function initialScenario(v: DiscountModel): DcfAssumptions {
  return { ...("kind" in v ? EQUITY_RATES : v.assumptions), growth: v.impliedGrowth ?? 0 };
}
export function ValuationLab({
  v,
  a,
  change,
  onCite,
}: {
  v: DiscountModel;
  a: DcfAssumptions;
  change: (a: DcfAssumptions) => void;
  onCite: (id: string) => void;
}) {
  const equity = "kind" in v;
  const base = equity ? v.base : v.fcf;
  const target = impliedGrowth(base, equity ? v.price : v.enterpriseValue, a);
  const result = dcf(base, a),
    price = scenarioValue(v, a);
  const rate = equity ? "Cost of equity" : "WACC";
  const grid = scenarioGrid(v, a);
  const controls = [
    [
      "growth",
      equity
        ? v.kind === "dividend"
          ? "Dividend growth"
          : "Equity cash flow growth"
        : "Firm cash flow growth",
      -50,
      100,
      0.25,
    ],
    [
      "discountRate",
      equity ? rate : "Discount rate (WACC)",
      Math.max(4, Math.round(a.terminalGrowth * 400) / 4 + 0.25),
      25,
      0.25,
    ],
    ["terminalGrowth", "Terminal growth", -2, Math.min(6, Math.round(a.discountRate * 400) / 4 - 0.25), 0.25],
  ] as const;
  const inputs = equity
    ? ([
        [
          "base",
          v.kind === "dividend"
            ? "Dividend per share"
            : v.kind === "ads"
              ? "Cash flow per ADS"
              : "Cash flow per share",
          perShare(v.base),
        ],
        ["price", "Closing price", perShare(v.price)],
      ] as const)
    : ([
        ["fcf", "Firm cash flow proxy", formatMoney(v.fcf)],
        ["cash", "Cash", formatMoney(v.cash)],
        ["debt", "Debt", formatMoney(v.debt)],
        ["enterpriseValue", "Indicative EV", formatMoney(v.enterpriseValue)],
        ["shares", "Shares", v.shares.toLocaleString()],
        ["price", "Closing price", perShare(v.price)],
      ] as const);
  const ids: Record<string, string | undefined> = v.factIds;
  return (
    <section className="card p-5" id="valuation">
      <h2 className="text-xl font-semibold">
        Valuation lab{equity ? " · " + modelNames[v.kind] : " · Firm cash flow"}
      </h2>
      <p className="my-2 text-sm text-ink-700">
        {equity ? (
          <>
            {modelBasis[v.kind]} FY{v.fy} base · {a.years} years · close on {v.priceDate}.
          </>
        ) : (
          <>
            Illustrative {a.years}-year scenario · FY{v.fy} operating cash flow less capex plus interest after
            an assumed {pct(v.taxRate)} tax shield. Balances at {v.balanceDate}, close on {v.priceDate}.
          </>
        )}
      </p>
      <div className="my-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div>
          {controls.map(([k, label, min, max, step]) => (
            <label key={k} className="mb-3 block text-sm font-medium">
              {label}
              <span className="float-right font-mono">{pct(a[k])}</span>
              <input
                aria-label={label}
                aria-valuetext={pct(a[k])}
                type="range"
                min={min}
                max={max}
                step={k === "growth" ? "any" : step}
                value={a[k] * 100}
                className="mt-1 block h-8 w-full accent-accent-600"
                onKeyDown={(e) => {
                  if (k === "growth" && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
                    e.preventDefault();
                    change({
                      ...a,
                      growth: Math.min(
                        1,
                        Math.max(
                          -0.5,
                          a.growth + (["ArrowLeft", "ArrowDown"].includes(e.key) ? -0.0025 : 0.0025),
                        ),
                      ),
                    });
                  }
                }}
                onChange={(e) => change({ ...a, [k]: Number(e.target.value) / 100 })}
              />
            </label>
          ))}
          <p className="mb-3 text-xs text-ink-700">
            {rate} must exceed terminal growth by at least 0.25 percentage points.
          </p>
          <div className="no-print flex flex-wrap gap-2">
            <button
              className="btn"
              disabled={target === undefined}
              onClick={() => target !== undefined && change({ ...a, growth: target })}
            >
              Market-implied growth
            </button>
            {!equity && v.suggestedGrowth !== undefined && (
              <button className="btn" onClick={() => change({ ...a, growth: v.suggestedGrowth! })}>
                Revenue CAGR {pct(v.suggestedGrowth)}
              </button>
            )}
            <button className="btn" onClick={() => change(initialScenario(v))}>
              Reset
            </button>
          </div>
          <p className="mt-3 text-sm">
            {target === undefined
              ? "No implied growth solution at these rates."
              : "Growth of " + pct(target) + " reproduces the closing price by construction."}
          </p>
        </div>
        <div>
          <p className="label">Scenario value per share</p>
          <output data-testid="scenario-price" className="text-3xl font-semibold">
            {perShare(price)}
          </output>
          {result ? (
            <p className="text-sm text-ink-700">
              {pct(result.terminalShare)} from the terminal value ·{" "}
              {price !== undefined && price >= v.price ? "above or at" : "below"} the close
            </p>
          ) : (
            <p role="alert">Set the discount rate above terminal growth.</p>
          )}
          <div className="mt-4 overflow-x-auto" role="region" aria-label="Scenario sensitivity" tabIndex={0}>
            <table className="w-full text-right text-xs">
              <caption className="mb-2 text-left font-medium">{rate} by growth · USD per share</caption>
              <thead>
                <tr>
                  <th>{rate}</th>
                  {grid[0].map((p, i) => (
                    <th key={i} className="px-2">
                      {pct(p.growth)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.map((row, i) => (
                  <tr key={i}>
                    <th>{pct(row[0].discountRate)}</th>
                    {row.map((p, j) => (
                      <td
                        data-testid={i === 2 && j === 2 ? "grid-center" : undefined}
                        key={j}
                        className={
                          "p-2 " +
                          (i === 2 && j === 2 ? "bg-ink-900 font-bold text-white" : "border-b border-ink-100")
                        }
                      >
                        {perShare(p.value)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {inputs.map(([k, label, n]) => (
          <button
            className="rounded-lg bg-ink-100 p-3 text-left text-sm"
            key={k}
            onClick={() => onCite(ids[k]!)}
          >
            <span className="block text-xs text-ink-700">{label}</span>
            {n} <span className="text-xs text-accent-600">{ids[k]}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-ink-700">
        {!equity && "The bridge excludes investments and other claims. "}The JSON export includes the current
        scenario. The evidence ledger retains the original assumptions.
      </p>
    </section>
  );
}

export function MultipleLab({
  v,
  multiple,
  setMultiple,
  onCite,
}: {
  v: EquityModel;
  multiple: number;
  setMultiple: (n: number) => void;
  onCite: (id: string) => void;
}) {
  const current = v.price / v.base;
  const pe = v.kind === "earnings";
  const ceiling = pe ? Math.min(10000, Math.max(40, Math.ceil(current * 2), multiple)) : 8;
  const reset = pe ? Math.max(0.1, Math.min(10000, current)) : 1;
  return (
    <section id="valuation" className="card p-5">
      <h2 className="text-xl font-semibold">Valuation lab · {modelNames[v.kind]}</h2>
      <p className="mt-2 text-sm text-ink-700">{modelBasis[v.kind]}</p>
      <div className="my-5 grid gap-5 md:grid-cols-2">
        <div>
          <label className="block text-sm font-medium">
            {pe ? "Earnings multiple" : "Book multiple"}{" "}
            <span className="float-right">{multiple.toFixed(2)}×</span>
            <input
              type="range"
              min="0.1"
              max={ceiling}
              step="any"
              value={multiple}
              aria-label={pe ? "Earnings multiple" : "Book multiple"}
              aria-valuetext={multiple.toFixed(2) + " times"}
              className="mt-2 block h-8 w-full accent-accent-600"
              onChange={(e) => setMultiple(Number(e.target.value))}
            />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="btn"
              disabled={current < 0.1 || current > ceiling}
              onClick={() => setMultiple(current)}
            >
              Market multiple {current.toFixed(2)}×
            </button>
            <button className="btn" onClick={() => setMultiple(reset)}>
              {pe ? "Reset to close" : "Reset to book"}
            </button>
          </div>
        </div>
        <div>
          <p className="label">Scenario value per share</p>
          <output data-testid="scenario-price" className="text-3xl font-semibold">
            {perShare(multiple * v.base)}
          </output>
          <p className="mt-1 text-sm text-ink-700">
            {pe ? "Annual diluted EPS" : "Parent equity per share"} × selected multiple
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3 text-sm">
        <button className="btn" onClick={() => onCite(v.factIds.base)}>
          FY{v.fy} {pe ? "diluted EPS" : "book per share"} {perShare(v.base)} · {v.factIds.base}
        </button>
        <button className="btn" onClick={() => onCite(v.factIds.price)}>
          Close {v.priceDate} · {perShare(v.price)} · {v.factIds.price}
        </button>
      </div>
    </section>
  );
}
