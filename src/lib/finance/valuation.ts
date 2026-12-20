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

export const DEFAULT_ASSUMPTIONS: Omit<DcfAssumptions, "growth"> = {
  discountRate: 0.09,
  terminalGrowth: 0.025,
  years: 10,
};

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
  if (
    ![a.years, a.growth, a.terminalGrowth, a.discountRate].every(isNum) ||
    !Number.isInteger(a.years) ||
    a.years > 100 ||
    a.terminalGrowth <= -1 ||
    !isNum(fcf0) ||
    a.years < 1 ||
    a.discountRate <= a.terminalGrowth ||
    a.discountRate <= -1 ||
    a.growth <= -1
  )
    return undefined;
  let pvForecast = 0;
  let cf = fcf0;
  for (let t = 1; t <= a.years; t++) {
    cf *= 1 + a.growth;
    pvForecast += cf / Math.pow(1 + a.discountRate, t);
  }
  const terminal = (cf * (1 + a.terminalGrowth)) / (a.discountRate - a.terminalGrowth);
  const pvTerminal = terminal / Math.pow(1 + a.discountRate, a.years);
  const enterpriseValue = pvForecast + pvTerminal;
  if (!Number.isFinite(enterpriseValue)) return;
  return {
    pvForecast,
    pvTerminal,
    enterpriseValue,
    terminalShare: enterpriseValue ? pvTerminal / enterpriseValue : 0,
  };
}

/** Value per share implied by a DCF: (enterprise value + net cash) / shares. */
export function dcfPerShare(
  fcf0: number,
  netCash: number,
  shares: number,
  a: DcfAssumptions,
): number | undefined {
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
export function impliedGrowth(
  fcf0: number,
  targetEv: number,
  a: Omit<DcfAssumptions, "growth">,
): number | undefined {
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
  /** Historical revenue CAGR when it fits within the supported scenario range. */
  suggestedGrowth?: number;
  balanceDate: string;
  taxRate: number;
  assumptions: Omit<DcfAssumptions, "growth">;
  factIds: Record<
    | "fcf"
    | "cash"
    | "debt"
    | "shares"
    | "price"
    | "marketCap"
    | "enterpriseValue"
    | "netCash"
    | "impliedGrowth"
    | "evToSales"
    | "evToFcf",
    string | undefined
  >;
}

const fmtPct = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * Adds enterprise value, EV multiples and the market-implied growth rate to the
 * fact ledger, and returns the inputs for the valuation panel.
 */
export function computeValuation(
  store: FactStore,
  ticker: string,
  fin: Financials,
  market: MarketFacts,
): { inputs?: ValuationInputs; facts: Record<string, Fact | undefined> } {
  const facts: Record<string, Fact | undefined> = {};
  const cur = fin.annual[fin.annual.length - 1];
  const mc = market.marketCap;
  if (fin.security === "bank" || fin.security === "insurance" || !cur || !mc || typeof mc.value !== "number")
    return { facts };
  const p = `FY${cur.fy}`;
  const get = (id?: string) => (id ? store.get(id) : undefined);
  const b = fin.latestBalance;
  const k = (name: string) => ticker + ".valuation." + name;
  const stop = (reason: string) => {
    fin.warnings.push(reason);
    return { facts };
  };
  if (
    !b ||
    !b.cash ||
    !b.longTermDebt ||
    (!b.presentedCurrent && (!b.currentDebt || !b.shortBorrowings)) ||
    [
      b.cash,
      b.longTermDebt,
      ...(b.presentedCurrent ? [b.presentedCurrent] : [b.currentDebt, b.shortBorrowings]),
    ].some((f) => !f || f.source.end !== b.end || !isNum(f.value) || f.value < 0)
  ) {
    return stop(
      "Enterprise value and firm DCF unavailable. Cash, noncurrent debt, current maturities and short borrowings must be reported for the same date.",
    );
  }
  const cash = Number(b.cash.value);
  const terms = b.presentedCurrent ? [b.presentedCurrent] : [b.currentDebt!, b.shortBorrowings!];
  const debt = terms.reduce((s, f) => s + Number(f.value), Number(b.longTermDebt.value));
  const bridge = "Balance at " + b.end;
  if (b.shortBorrowings?.source.concept?.endsWith(":CommercialPaper"))
    fin.warnings.push(
      "Short borrowing coverage is limited to commercial paper. Other short-term claims may be missing.",
    );
  const debtF = store.addComputed(
    k("debt"),
    "Debt in bridge",
    debt,
    "USD",
    b.presentedCurrent
      ? "Noncurrent debt + separately presented current borrowings"
      : "Noncurrent term debt + current maturities + short borrowings",
    [b.longTermDebt, ...terms],
    bridge,
  )!;
  facts.netCash = store.addComputed(
    k("netCash"),
    "Cash less debt",
    cash - debt,
    "USD",
    "Cash less debt in bridge",
    [b.cash, debtF],
    bridge,
  );
  const ev = mc.value + debt - cash;
  facts.enterpriseValue = store.addComputed(
    k("enterpriseValue"),
    "Indicative enterprise value",
    ev,
    "USD",
    "Market value less net cash. Other claims and investments excluded.",
    [mc, facts.netCash],
    bridge + " · " + mc.period,
  );
  const sales = fin.ttm.revenue ?? get(cur.factIds.revenue);
  facts.evToSales = store.addComputed(
    k("evToSales"),
    "EV to sales",
    safeDiv(ev, sales?.value as number),
    "x",
    "Enterprise value / sales",
    [facts.enterpriseValue, sales],
    sales?.period,
  );
  const cashFlow = get(cur.factIds.freeCashFlow),
    interest = get(cur.factIds.interestPaid);
  if (
    !cashFlow ||
    !interest ||
    !isNum(interest.value) ||
    interest.value < 0 ||
    !get(cur.factIds.operatingCashFlow)?.source.concept?.startsWith("us-gaap:")
  ) {
    return stop(
      "Firm DCF withheld. The US GAAP cash flow proxy needs operating cash flow, capex and cash interest paid.",
    );
  }
  // A scenario assumption, not a claim about the issuer's actual tax shield.
  const taxRate = 0.25;
  const fcf = Number(cashFlow.value) + interest.value * (1 - taxRate);
  const fcfF = store.addComputed(
    k("fcff"),
    "Firm cash flow proxy",
    fcf,
    "USD",
    "Operating cash flow less capex + cash interest paid × (1 − assumed 25% tax rate)",
    [cashFlow, interest],
    p,
  )!;
  facts.evToFcf =
    fcf > 0
      ? store.addComputed(
          k("evToFcf"),
          "EV / firm cash flow proxy",
          ev / fcf,
          "x",
          "Enterprise value / firm cash flow proxy",
          [facts.enterpriseValue, fcfF],
          p,
        )
      : undefined;
  if (fcf <= 0 || ev <= 0) return stop("This DCF requires positive firm cash flow and enterprise value.");
  const a = DEFAULT_ASSUMPTIONS;
  const g = impliedGrowth(fcf, ev, a);
  facts.impliedGrowth = store.addComputed(
    k("impliedGrowth"),
    "Market-implied growth",
    g,
    "percent",
    `Solve for g so the sum of annual discounted firm cash flows growing at g for ${a.years} years plus discounted Gordon terminal value equals EV. WACC ${fmtPct(a.discountRate)}, terminal growth ${fmtPct(a.terminalGrowth)}.`,
    [fcfF, facts.enterpriseValue],
    p,
  );
  if (!isNum(g)) fin.warnings.push("No implied growth solution in the supported range.");
  const shares = fin.sharesOutstanding?.value,
    price = market.lastClose?.value;
  if (!isNum(shares) || !isNum(price)) return { facts };
  const historical = fin.ratios.revenueCagr?.value;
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
      balanceDate: b.end,
      taxRate,
      priceDate: market.lastClose?.source.end ?? "",
      marketCap: mc.value,
      enterpriseValue: ev,
      impliedGrowth: g,
      suggestedGrowth: isNum(historical) && historical >= -0.5 && historical <= 1 ? historical : undefined,
      assumptions: a,
      factIds: {
        fcf: fcfF.id,
        cash: b.cash.id,
        debt: debtF.id,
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
export type DiscountModel = ValuationInputs | import("./equity").EquityModel;
export function scenarioValue(v: DiscountModel, a: DcfAssumptions) {
  return "kind" in v ? dcf(v.base, a)?.enterpriseValue : dcfPerShare(v.fcf, v.netCash, v.shares, a);
}
export function scenarioGrid(v: DiscountModel, a: DcfAssumptions) {
  return [-2, -1, 0, 1, 2].map((i) =>
    [-2, -1, 0, 1, 2].map((j) => {
      const assumptions = { ...a, discountRate: a.discountRate + i * 0.005, growth: a.growth + j * 0.01 };
      return { ...assumptions, value: scenarioValue(v, assumptions) };
    }),
  );
}
