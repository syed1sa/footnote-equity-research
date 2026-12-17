// Valuation maths: enterprise value, a two-stage discounted cash flow model
// and a reverse DCF that asks what growth the current price already assumes.
// Everything here is plain code with hand-checked unit tests. The model never
// does this arithmetic.

import type { FactStore } from "../facts";
import type { Fact } from "../types";
import type { Financials } from "./statements";
import type { MarketFacts } from "../writer/context";
import { isNum, safeDiv } from "./math";

export interface DcfAssumptions {
  /** Annual free cash flow growth during the forecast years, e.g. 0.12. */
  growth: number;
  /** Discount rate (required return), e.g. 0.09. */
  discountRate: number;
  /** Growth for ever after the forecast, e.g. 0.025. Must be below the discount rate. */
  terminalGrowth: number;
  /** Number of forecast years, usually 10. */
  years: number;
}

export const DEFAULT_ASSUMPTIONS: Omit<DcfAssumptions, "growth"> = { discountRate: 0.09, terminalGrowth: 0.025, years: 10 };

export interface DcfResult {
  /** Present value of the forecast years' cash flows. */
  pvForecast: number;
  /** Present value of the terminal value. */
  pvTerminal: number;
  /** pvForecast + pvTerminal: the value of the operating business. */
  enterpriseValue: number;
  /** Share of the value that comes from the terminal value (0 to 1). */
  terminalShare: number;
}

/**
 * Two-stage DCF on free cash flow. Year t cash flow is fcf0 x (1 + g)^t for
 * t = 1..years, then a Gordon growth terminal value at the end of the last year.
 */
export function dcf(fcf0: number, a: DcfAssumptions): DcfResult | undefined {
  if (!isNum(fcf0) || a.years < 1 || a.discountRate <= a.terminalGrowth || a.discountRate <= -1 || a.growth <= -1) return undefined;
  let pvForecast = 0;
  let cf = fcf0;
  for (let t = 1; t <= a.years; t++) {
    cf *= 1 + a.growth;
    pvForecast += cf / Math.pow(1 + a.discountRate, t);
  }
  const terminal = (cf * (1 + a.terminalGrowth)) / (a.discountRate - a.terminalGrowth);
  const pvTerminal = terminal / Math.pow(1 + a.discountRate, a.years);
  const enterpriseValue = pvForecast + pvTerminal;
  return { pvForecast, pvTerminal, enterpriseValue, terminalShare: enterpriseValue ? pvTerminal / enterpriseValue : 0 };
}

/** Value per share implied by a DCF: (enterprise value + net cash) / shares. */
export function dcfPerShare(fcf0: number, netCash: number, shares: number, a: DcfAssumptions): number | undefined {
  const r = dcf(fcf0, a);
  if (!r || !isNum(shares) || shares <= 0) return undefined;
  return (r.enterpriseValue + netCash) / shares;
}

/**
 * Reverse DCF: the constant growth rate over the forecast years that makes the
 * DCF enterprise value equal `targetEv`. Solved by bisection, since value
 * rises steadily with growth. Undefined when free cash flow is not positive or
 * no rate between -50% and +100% a year fits.
 */
export function impliedGrowth(fcf0: number, targetEv: number, a: Omit<DcfAssumptions, "growth">): number | undefined {
  if (!isNum(fcf0) || !isNum(targetEv) || fcf0 <= 0 || targetEv <= 0) return undefined;
  const ev = (g: number) => dcf(fcf0, { ...a, growth: g })?.enterpriseValue;
  let lo = -0.5;
  let hi = 1.0;
  const evLo = ev(lo);
  const evHi = ev(hi);
  if (evLo === undefined || evHi === undefined || targetEv < evLo || targetEv > evHi) return undefined;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const v = ev(mid)!;
    if (Math.abs(v - targetEv) / targetEv < 1e-10) return mid;
    if (v < targetEv) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Everything the interactive valuation panel needs, with the fact ids behind each input. */
export interface ValuationInputs {
  fy: number;
  fcf: number;
  cash: number;
  debt: number;
  netCash: number;
  shares: number;
  price: number;
  priceDate: string;
  marketCap: number;
  enterpriseValue: number;
  impliedGrowth?: number;
  /** Historical revenue CAGR, clamped to 0% to 30% and rounded to half a point, offered as an alternative growth setting. */
  suggestedGrowth: number;
  assumptions: Omit<DcfAssumptions, "growth">;
  factIds: Record<"fcf" | "cash" | "debt" | "shares" | "price" | "marketCap" | "enterpriseValue" | "netCash" | "impliedGrowth" | "evToSales" | "evToFcf", string | undefined>;
}

const fmtPct = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * Adds enterprise value, EV multiples and the market-implied growth rate to the
 * fact ledger, and returns the inputs for the valuation panel.
 */
export function computeValuation(store: FactStore, ticker: string, fin: Financials, market: MarketFacts): { inputs?: ValuationInputs; facts: Record<string, Fact | undefined> } {
  const facts: Record<string, Fact | undefined> = {};
  const cur = fin.annual[fin.annual.length - 1];
  const mc = market.marketCap;
  if (!cur || !mc || typeof mc.value !== "number") return { facts };
  const p = `FY${cur.fy}`;
  const get = (id?: string) => (id ? store.get(id) : undefined);
  const cashF = get(cur.factIds.cash);
  const debtF = get(cur.factIds.longTermDebt);
  const cash = (cashF?.value as number | undefined) ?? 0;
  const debt = (debtF?.value as number | undefined) ?? 0;
  const k = (name: string) => `${ticker}.valuation.${name}`;

  facts.netCash = cashF
    ? store.addComputed(k("netCash"), "Net cash (cash minus long-term debt; negative means net debt)", cash - debt, "USD", "cash and equivalents - long-term debt", [cashF, debtF], `end of ${p}`)
    : undefined;
  facts.enterpriseValue = store.addComputed(
    k("enterpriseValue"),
    "Enterprise value",
    mc.value - (facts.netCash ? cash - debt : -debt),
    "USD",
    "market cap + long-term debt - cash",
    [mc, debtF, cashF],
    mc.period,
  );
  const ev = facts.enterpriseValue?.value as number | undefined;
  const sales = fin.ttm.revenue ?? get(cur.factIds.revenue);
  facts.evToSales = store.addComputed(k("evToSales"), `EV to sales (${sales?.period?.startsWith("TTM") ? "trailing twelve months" : sales?.period ?? p})`, safeDiv(ev, sales?.value as number), "x", "enterprise value / revenue", [facts.enterpriseValue, sales], mc.period);
  const fcfF = get(cur.factIds.freeCashFlow);
  const fcf = fcfF?.value as number | undefined;
  facts.evToFcf = isNum(fcf) && fcf > 0 ? store.addComputed(k("evToFcf"), `EV to free cash flow (${p})`, safeDiv(ev, fcf), "x", "enterprise value / free cash flow", [facts.enterpriseValue, fcfF], mc.period) : undefined;

  const a = DEFAULT_ASSUMPTIONS;
  const g = isNum(fcf) && isNum(ev) ? impliedGrowth(fcf, ev, a) : undefined;
  facts.impliedGrowth = store.addComputed(
    k("impliedGrowth"),
    `Free cash flow growth the share price implies (reverse DCF: ${a.years} years, ${fmtPct(a.discountRate)} discount rate, ${fmtPct(a.terminalGrowth)} terminal growth)`,
    g,
    "percent",
    `growth g that makes the DCF of ${p} free cash flow equal enterprise value`,
    [fcfF, facts.enterpriseValue],
    mc.period,
  );

  const shares = fin.sharesOutstanding?.value as number | undefined;
  const price = market.lastClose?.value as number | undefined;
  if (!isNum(fcf) || !isNum(shares) || !isNum(price) || !isNum(ev)) return { facts };
  const cagr = fin.ratios.revenueCagr?.value as number | undefined;
  const suggestedGrowth = Math.round(Math.min(0.3, Math.max(0, isNum(cagr) ? cagr : 0.05)) * 200) / 200;
  return {
    facts,
    inputs: {
      fy: cur.fy,
      fcf,
      cash,
      debt,
      netCash: cash - debt,
      shares,
      price,
      priceDate: (market.lastClose?.period ?? "").replace(/^close on /, ""),
      marketCap: mc.value,
      enterpriseValue: ev,
      impliedGrowth: g,
      suggestedGrowth,
      assumptions: a,
      factIds: {
        fcf: fcfF?.id,
        cash: cashF?.id,
        debt: debtF?.id,
        shares: fin.sharesOutstanding?.id,
        price: market.lastClose?.id,
        marketCap: mc.id,
        enterpriseValue: facts.enterpriseValue?.id,
        netCash: facts.netCash?.id,
        impliedGrowth: facts.impliedGrowth?.id,
        evToSales: facts.evToSales?.id,
        evToFcf: facts.evToFcf?.id,
      },
    },
  };
}
