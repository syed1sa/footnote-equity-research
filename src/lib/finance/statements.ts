import type { FactStore } from "../facts";
import type { CompanyFactsFile } from "../sec/edgar";
import {
  annualSeries,
  quarterlySeries,
  latestSharesOutstanding,
  type LineItem,
  type Observation,
  type QuarterObs,
} from "../sec/xbrl";
import type { AnnualRow, Fact, QuarterRow, Unit } from "../types";
import { cagr, growth, isNum, returnOnAverage, safeDiv, trailingFour } from "./math";

const LABELS: Record<LineItem, string> = {
  revenue: "Revenue",
  costOfRevenue: "Cost of revenue",
  grossProfit: "Gross profit",
  operatingIncome: "Operating income",
  netIncome: "Net income",
  epsDiluted: "Diluted EPS",
  operatingCashFlow: "Operating cash flow",
  capex: "Capital expenditure",
  researchAndDevelopment: "R&D expense",
  dilutedShares: "Diluted weighted shares",
  totalAssets: "Total assets",
  totalLiabilities: "Total liabilities",
  equity: "Shareholders' equity",
  liabilitiesAndEquity: "Total liabilities and equity",
  currentAssets: "Current assets",
  currentLiabilities: "Current liabilities",
  cash: "Cash and equivalents",
  longTermDebt: "Long-term debt",
};

const unitOf = (item: LineItem): Unit => (item === "epsDiluted" ? "USD/share" : item === "dilutedShares" ? "shares" : "USD");

export function addObservation(store: FactStore, ticker: string, obs: Observation, period: string, keyPrefix = ""): Fact {
  return store.add(
    `${keyPrefix}${ticker}.${obs.item}.${period}`,
    LABELS[obs.item],
    obs.value,
    unitOf(obs.item),
    {
      kind: "sec-xbrl",
      provider: "SEC EDGAR (XBRL)",
      title: `${obs.form} filed ${obs.filed}`,
      url: obs.url,
      form: obs.form,
      accession: obs.accession,
      filed: obs.filed,
      concept: obs.concept,
    },
    period,
  );
}

const ROW_ITEMS: LineItem[] = [
  "revenue",
  "costOfRevenue",
  "grossProfit",
  "operatingIncome",
  "netIncome",
  "epsDiluted",
  "operatingCashFlow",
  "capex",
  "researchAndDevelopment",
  "dilutedShares",
  "totalAssets",
  "totalLiabilities",
  "equity",
  "currentAssets",
  "currentLiabilities",
  "cash",
  "longTermDebt",
];

export interface Financials {
  annual: AnnualRow[];
  quarters: { revenue: QuarterObs[]; netIncome: QuarterObs[] };
  ttm: { revenue?: Fact; netIncome?: Fact };
  sharesOutstanding?: Fact;
  ratios: Record<string, Fact | undefined>;
  /** The last eight quarters as cited rows (subject company only). */
  quarterRows: QuarterRow[];
}

/**
 * Turns raw XBRL into annual statements, stores every reported number as a
 * cited fact, and computes ratios as computed facts that point to their inputs.
 */
export function buildFinancials(
  facts: CompanyFactsFile,
  ticker: string,
  cik: string,
  store: FactStore,
  opts: { years?: number; keyPrefix?: string; quarterly?: boolean } = {},
): Financials {
  const years = opts.years ?? 6;
  const kp = opts.keyPrefix ?? "";
  const series = new Map<LineItem, Map<number, Observation>>();
  for (const item of [...ROW_ITEMS, "liabilitiesAndEquity" as LineItem]) series.set(item, annualSeries(facts, item, cik));

  const allYears = new Set<number>();
  for (const fy of series.get("revenue")!.keys()) allYears.add(fy);
  for (const fy of series.get("netIncome")!.keys()) allYears.add(fy);
  const fys = [...allYears].sort((a, b) => a - b).slice(-years);

  const annual: AnnualRow[] = fys.map((fy) => {
    const row: AnnualRow = { fy, periodEnd: "", factIds: {} };
    for (const item of ROW_ITEMS) {
      const obs = series.get(item)!.get(fy);
      if (!obs) continue;
      const f = addObservation(store, ticker, obs, `FY${fy}`, kp);
      (row as unknown as Record<string, number>)[item] = obs.value;
      row.factIds[item as keyof AnnualRow["factIds"]] = f.id;
      if (!row.periodEnd || obs.end > row.periodEnd) row.periodEnd = obs.end;
    }
    // Derive gross profit and liabilities when they are not tagged directly.
    if (!isNum(row.grossProfit) && isNum(row.revenue) && isNum(row.costOfRevenue)) {
      row.grossProfit = row.revenue - row.costOfRevenue;
      const f = store.addComputed(
        `${kp}${ticker}.grossProfit.FY${fy}`,
        "Gross profit (revenue minus cost of revenue)",
        row.grossProfit,
        "USD",
        "revenue - costOfRevenue",
        [row.factIds.revenue, row.factIds.costOfRevenue],
        `FY${fy}`,
      );
      if (f) row.factIds.grossProfit = f.id;
    }
    const le = series.get("liabilitiesAndEquity")!.get(fy);
    if (!isNum(row.totalLiabilities) && le && isNum(row.equity)) {
      const leFact = addObservation(store, ticker, le, `FY${fy}`, kp);
      row.totalLiabilities = le.value - row.equity;
      const f = store.addComputed(
        `${kp}${ticker}.totalLiabilities.FY${fy}`,
        "Total liabilities (liabilities and equity minus equity)",
        row.totalLiabilities,
        "USD",
        "liabilitiesAndEquity - equity",
        [leFact, row.factIds.equity],
        `FY${fy}`,
      );
      if (f) row.factIds.totalLiabilities = f.id;
    }
    if (isNum(row.operatingCashFlow) && isNum(row.capex)) {
      row.freeCashFlow = row.operatingCashFlow - row.capex;
      const f = store.addComputed(
        `${kp}${ticker}.freeCashFlow.FY${fy}`,
        "Free cash flow (operating cash flow minus capex)",
        row.freeCashFlow,
        "USD",
        "operatingCashFlow - capex",
        [row.factIds.operatingCashFlow, row.factIds.capex],
        `FY${fy}`,
      );
      if (f) row.factIds.freeCashFlow = f.id;
    }
    return row;
  });

  const quarters = {
    revenue: opts.quarterly === false ? [] : quarterlySeries(facts, "revenue", cik),
    netIncome: opts.quarterly === false ? [] : quarterlySeries(facts, "netIncome", cik),
  };

  const ttm: Financials["ttm"] = {};
  for (const item of ["revenue", "netIncome"] as const) {
    const qs = quarters[item];
    const t = trailingFour(qs.map((q) => ({ end: q.end, value: q.value })));
    const lastAnnualEnd = annual[annual.length - 1]?.periodEnd ?? "";
    if (t && t.ends[3] > lastAnnualEnd) {
      const inputs = qs.slice(-4).map((q) => addObservation(store, ticker, q, q.label + (q.derived ? " (derived)" : ""), kp));
      ttm[item] = store.addComputed(
        `${kp}${ticker}.${item}.TTM`,
        `${LABELS[item]}, trailing twelve months`,
        t.value,
        "USD",
        "sum of the last four quarters",
        inputs,
        `TTM to ${t.ends[3]}`,
      );
    }
  }

  const so = latestSharesOutstanding(facts, cik);
  const sharesOutstanding = so
    ? store.add(`${kp}${ticker}.sharesOutstanding`, "Shares outstanding (cover page)", so.value, "shares", {
        kind: "sec-xbrl",
        provider: "SEC EDGAR (XBRL)",
        title: `${so.form} filed ${so.filed}`,
        url: so.url,
        form: so.form,
        accession: so.accession,
        filed: so.filed,
        concept: so.concept,
      }, `as of ${so.end}`)
    : undefined;

  const quarterRows: QuarterRow[] = [];
  if (!kp) {
    const ends = [...new Set([...quarters.revenue, ...quarters.netIncome].map((q) => q.end))].sort().slice(-8);
    for (const end of ends) {
      const r = quarters.revenue.find((q) => q.end === end);
      const n = quarters.netIncome.find((q) => q.end === end);
      const label = (r ?? n)!.label;
      const period = (q: QuarterObs) => q.label + (q.derived ? " (derived)" : "");
      const rf = r ? addObservation(store, ticker, r, period(r), kp) : undefined;
      const nf = n ? addObservation(store, ticker, n, period(n), kp) : undefined;
      quarterRows.push({ label, end, revenue: r?.value, netIncome: n?.value, derived: Boolean(r?.derived || n?.derived), factIds: { revenue: rf?.id, netIncome: nf?.id } });
    }
  }

  return { annual, quarters, ttm, sharesOutstanding, ratios: computeRatios(annual, ticker, store, kp), quarterRows };
}

/** Ratios for the latest fiscal year, each stored as a computed fact. */
export function computeRatios(annual: AnnualRow[], ticker: string, store: FactStore, kp = ""): Record<string, Fact | undefined> {
  const out: Record<string, Fact | undefined> = {};
  const cur = annual[annual.length - 1];
  const prev = annual[annual.length - 2];
  if (!cur) return out;
  const p = `FY${cur.fy}`;
  const k = (name: string) => `${kp}${ticker}.ratio.${name}.${p}`;
  const id = cur.factIds;

  out.revenueGrowth = store.addComputed(k("revenueGrowth"), "Revenue growth, year on year", growth(cur.revenue, prev?.revenue), "percent", "(revenue - prior revenue) / prior revenue", [id.revenue, prev?.factIds.revenue], p);
  const first = annual.find((r) => isNum(r.revenue));
  if (first && first.fy < cur.fy) {
    const yrs = cur.fy - first.fy;
    out.revenueCagr = store.addComputed(k("revenueCagr"), `Revenue CAGR over ${yrs} years`, cagr(cur.revenue, first.revenue, yrs), "percent", `(revenue / revenue ${yrs} years earlier)^(1/${yrs}) - 1`, [id.revenue, first.factIds.revenue], `FY${first.fy} to FY${cur.fy}`);
  }
  out.netIncomeGrowth = store.addComputed(k("netIncomeGrowth"), "Net income growth, year on year", growth(cur.netIncome, prev?.netIncome), "percent", "(net income - prior net income) / |prior net income|", [id.netIncome, prev?.factIds.netIncome], p);
  out.epsGrowth = store.addComputed(k("epsGrowth"), "Diluted EPS growth, year on year", growth(cur.epsDiluted, prev?.epsDiluted), "percent", "(EPS - prior EPS) / |prior EPS|", [id.epsDiluted, prev?.factIds.epsDiluted], p);
  out.grossMargin = store.addComputed(k("grossMargin"), "Gross margin", safeDiv(cur.grossProfit, cur.revenue), "percent", "gross profit / revenue", [id.grossProfit, id.revenue], p);
  out.operatingMargin = store.addComputed(k("operatingMargin"), "Operating margin", safeDiv(cur.operatingIncome, cur.revenue), "percent", "operating income / revenue", [id.operatingIncome, id.revenue], p);
  out.netMargin = store.addComputed(k("netMargin"), "Net margin", safeDiv(cur.netIncome, cur.revenue), "percent", "net income / revenue", [id.netIncome, id.revenue], p);
  out.fcfMargin = store.addComputed(k("fcfMargin"), "Free cash flow margin", safeDiv(cur.freeCashFlow, cur.revenue), "percent", "free cash flow / revenue", [id.freeCashFlow, id.revenue], p);
  out.rdIntensity = store.addComputed(k("rdIntensity"), "R&D as a share of revenue", safeDiv(cur.researchAndDevelopment, cur.revenue), "percent", "R&D expense / revenue", [id.researchAndDevelopment, id.revenue], p);
  out.roe = store.addComputed(k("roe"), "Return on average equity", returnOnAverage(cur.netIncome, cur.equity, prev?.equity), "percent", "net income / average of opening and closing equity", [id.netIncome, id.equity, prev?.factIds.equity], p);
  out.roa = store.addComputed(k("roa"), "Return on average assets", returnOnAverage(cur.netIncome, cur.totalAssets, prev?.totalAssets), "percent", "net income / average of opening and closing total assets", [id.netIncome, id.totalAssets, prev?.factIds.totalAssets], p);
  out.currentRatio = store.addComputed(k("currentRatio"), "Current ratio", safeDiv(cur.currentAssets, cur.currentLiabilities), "ratio", "current assets / current liabilities", [id.currentAssets, id.currentLiabilities], p);
  out.debtToEquity = store.addComputed(k("debtToEquity"), "Long-term debt to equity", safeDiv(cur.longTermDebt, cur.equity), "ratio", "long-term debt / shareholders' equity", [id.longTermDebt, id.equity], p);
  if (prev) {
    const pp = `FY${prev.fy}`;
    const kPrev = (name: string) => `${kp}${ticker}.ratio.${name}.${pp}`;
    const opPrev = store.addComputed(kPrev("operatingMargin"), "Operating margin", safeDiv(prev.operatingIncome, prev.revenue), "percent", "operating income / revenue", [prev.factIds.operatingIncome, prev.factIds.revenue], pp);
    const gmPrev = store.addComputed(kPrev("grossMargin"), "Gross margin", safeDiv(prev.grossProfit, prev.revenue), "percent", "gross profit / revenue", [prev.factIds.grossProfit, prev.factIds.revenue], pp);
    const diff = (a?: Fact, b?: Fact) => (a && b ? (a.value as number) - (b.value as number) : undefined);
    out.operatingMarginChange = store.addComputed(k("operatingMarginChange"), "Change in operating margin (percentage points)", diff(out.operatingMargin, opPrev), "percent", "operating margin - prior operating margin", [out.operatingMargin, opPrev], `FY${prev.fy} to FY${cur.fy}`);
    out.grossMarginChange = store.addComputed(k("grossMarginChange"), "Change in gross margin (percentage points)", diff(out.grossMargin, gmPrev), "percent", "gross margin - prior gross margin", [out.grossMargin, gmPrev], `FY${prev.fy} to FY${cur.fy}`);
  }
  out.liabilitiesToAssets = store.addComputed(k("liabilitiesToAssets"), "Liabilities to assets", safeDiv(cur.totalLiabilities, cur.totalAssets), "percent", "total liabilities / total assets", [id.totalLiabilities, id.totalAssets], p);
  return out;
}
