import type { CompanyFactsFile, XbrlPoint } from "./edgar";
import { filingIndexUrl } from "./edgar";

// Maps the line items we need to XBRL concepts, in priority order. Companies
// switch concepts over the years (e.g. Revenues -> RevenueFromContract...),
// so we resolve the concept separately for every period.
export const CONCEPTS = {
  revenue: [
    "us-gaap:Revenues",
    "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
    "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax",
    "us-gaap:SalesRevenueNet",
    "us-gaap:SalesRevenueGoodsNet",
    "ifrs-full:Revenue",
  ],
  costOfRevenue: [
    "us-gaap:CostOfRevenue",
    "us-gaap:CostOfGoodsAndServicesSold",
    "us-gaap:CostOfGoodsSold",
    "ifrs-full:CostOfSales",
  ],
  grossProfit: ["us-gaap:GrossProfit", "ifrs-full:GrossProfit"],
  operatingIncome: ["us-gaap:OperatingIncomeLoss", "ifrs-full:ProfitLossFromOperatingActivities"],
  netIncome: [
    "us-gaap:NetIncomeLoss",
    "us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic",
    "us-gaap:ProfitLoss",
    "ifrs-full:ProfitLossAttributableToOwnersOfParent",
    "ifrs-full:ProfitLoss",
  ],
  epsDiluted: ["us-gaap:EarningsPerShareDiluted", "ifrs-full:DilutedEarningsLossPerShare"],
  operatingCashFlow: [
    "us-gaap:NetCashProvidedByUsedInOperatingActivities",
    "us-gaap:NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    "ifrs-full:CashFlowsFromUsedInOperatingActivities",
  ],
  capex: [
    "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment",
    "us-gaap:PaymentsToAcquireProductiveAssets",
    "ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
  ],
  researchAndDevelopment: ["us-gaap:ResearchAndDevelopmentExpense", "ifrs-full:ResearchAndDevelopmentExpense"],
  dilutedShares: ["us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding"],
  totalAssets: ["us-gaap:Assets", "ifrs-full:Assets"],
  totalLiabilities: ["us-gaap:Liabilities", "ifrs-full:Liabilities"],
  equity: [
    "us-gaap:StockholdersEquity",
    "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    "ifrs-full:EquityAttributableToOwnersOfParent",
    "ifrs-full:Equity",
  ],
  liabilitiesAndEquity: ["us-gaap:LiabilitiesAndStockholdersEquity", "ifrs-full:EquityAndLiabilities"],
  currentAssets: ["us-gaap:AssetsCurrent", "ifrs-full:CurrentAssets"],
  currentLiabilities: ["us-gaap:LiabilitiesCurrent", "ifrs-full:CurrentLiabilities"],
  cash: [
    "us-gaap:CashAndCashEquivalentsAtCarryingValue",
    "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    "ifrs-full:CashAndCashEquivalents",
  ],
  longTermDebt: ["us-gaap:LongTermDebtNoncurrent", "us-gaap:LongTermDebt"],
} as const;

export type LineItem = keyof typeof CONCEPTS;

/** Balance sheet items are measured at a point in time; the rest over a period. */
export const INSTANT_ITEMS = new Set<LineItem>([
  "totalAssets",
  "totalLiabilities",
  "equity",
  "liabilitiesAndEquity",
  "currentAssets",
  "currentLiabilities",
  "cash",
  "longTermDebt",
]);

const ANNUAL_FORMS = new Set(["10-K", "10-K/A", "20-F", "20-F/A", "40-F", "40-F/A", "10-KT"]);
const QUARTER_FORMS = new Set(["10-Q", "10-Q/A"]);

export interface Observation {
  item: LineItem;
  concept: string;
  value: number;
  start?: string;
  end: string;
  form: string;
  accession: string;
  filed: string;
  url: string;
  unit: string;
}

const DAY = 86_400_000;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** Fiscal year label from a period end date (52/53-week years ending in early January belong to the prior year). */
export function fiscalYearOf(end: string): number {
  const d = new Date(end + "T00:00:00Z");
  const y = d.getUTCFullYear();
  return d.getUTCMonth() === 0 && d.getUTCDate() <= 10 ? y - 1 : y;
}

function pointsFor(facts: CompanyFactsFile, concept: string, preferUnits: string[]): { unit: string; points: XbrlPoint[] } | undefined {
  const [taxonomy, name] = concept.split(":");
  const node = facts.facts?.[taxonomy]?.[name];
  if (!node) return undefined;
  for (const u of preferUnits) {
    if (node.units[u]?.length) return { unit: u, points: node.units[u] };
  }
  return undefined;
}

function unitsFor(item: LineItem): string[] {
  if (item === "epsDiluted") return ["USD/shares"];
  if (item === "dilutedShares") return ["shares"];
  return ["USD"];
}

/** Keeps the latest-filed value for each period (so restatements win). */
function latestByPeriod(points: XbrlPoint[], keyOf: (p: XbrlPoint) => string): Map<string, XbrlPoint> {
  const out = new Map<string, XbrlPoint>();
  for (const p of points) {
    const k = keyOf(p);
    const prev = out.get(k);
    if (!prev || p.filed > prev.filed) out.set(k, p);
  }
  return out;
}

function toObservation(item: LineItem, concept: string, unit: string, p: XbrlPoint, cik: string): Observation {
  return {
    item,
    concept,
    value: p.val,
    start: p.start,
    end: p.end,
    form: p.form,
    accession: p.accn,
    filed: p.filed,
    url: filingIndexUrl(cik, p.accn),
    unit,
  };
}

/**
 * Annual observations for one line item, keyed by fiscal year.
 * Flows need a ~1 year duration; instants need to come from an annual report.
 */
export function annualSeries(facts: CompanyFactsFile, item: LineItem, cik: string): Map<number, Observation> {
  const out = new Map<number, Observation>();
  for (const concept of CONCEPTS[item]) {
    const found = pointsFor(facts, concept, unitsFor(item));
    if (!found) continue;
    const annual = found.points.filter((p) => {
      if (!ANNUAL_FORMS.has(p.form)) return false;
      if (INSTANT_ITEMS.has(item)) return !p.start;
      if (!p.start) return false;
      const d = daysBetween(p.start, p.end);
      return d >= 340 && d <= 380;
    });
    const byEnd = latestByPeriod(annual, (p) => `${p.start ?? ""}|${p.end}`);
    for (const p of byEnd.values()) {
      const fy = fiscalYearOf(p.end);
      // Earlier concept in the priority list wins for the same year.
      if (!out.has(fy)) out.set(fy, toObservation(item, concept, found.unit, p, cik));
    }
  }
  return out;
}

export interface QuarterObs extends Observation {
  label: string;
  derived?: boolean;
}

/**
 * Discrete quarterly values for a flow item. Q4 is rarely reported on its
 * own, so it is derived as the fiscal year total minus the first nine months.
 */
export function quarterlySeries(facts: CompanyFactsFile, item: LineItem, cik: string): QuarterObs[] {
  if (INSTANT_ITEMS.has(item)) return [];
  const annual = annualSeries(facts, item, cik);
  const quarters = new Map<string, QuarterObs>();
  const nineMonths = new Map<string, Observation>();

  for (const concept of CONCEPTS[item]) {
    const found = pointsFor(facts, concept, unitsFor(item));
    if (!found) continue;
    const qs = found.points.filter((p) => p.start && (QUARTER_FORMS.has(p.form) || ANNUAL_FORMS.has(p.form)));
    const latest = latestByPeriod(qs, (p) => `${p.start}|${p.end}`);
    for (const p of latest.values()) {
      const d = daysBetween(p.start!, p.end);
      if (d >= 80 && d <= 100 && !quarters.has(p.end)) {
        quarters.set(p.end, { ...toObservation(item, concept, found.unit, p, cik), label: "" });
      } else if (d >= 260 && d <= 285 && !nineMonths.has(p.end)) {
        nineMonths.set(p.end, toObservation(item, concept, found.unit, p, cik));
      }
    }
  }

  // Derive Q4 = FY - 9M where the 9M period starts on the same day as the year.
  for (const [, fy] of annual) {
    if (quarters.has(fy.end) || !fy.start) continue;
    const nine = [...nineMonths.values()].find((n) => n.start === fy.start);
    if (!nine || item === "epsDiluted") continue; // EPS does not subtract cleanly.
    quarters.set(fy.end, {
      ...fy,
      value: fy.value - nine.value,
      start: nine.end,
      derived: true,
      label: "",
    });
  }

  const sorted = [...quarters.values()].sort((a, b) => a.end.localeCompare(b.end));
  // Label quarters relative to the fiscal year they fall in.
  const fyEnds = [...annual.values()].map((o) => o.end).sort();
  for (const q of sorted) {
    let fyEnd = fyEnds.find((e) => e >= q.end);
    let fy: number;
    if (fyEnd) fy = fiscalYearOf(fyEnd);
    else {
      // Quarter of a fiscal year not yet closed: extend the last year end by 12 months.
      const last = fyEnds[fyEnds.length - 1];
      fy = last ? fiscalYearOf(last) + Math.ceil(daysBetween(last, q.end) / 366 + 0.001) : fiscalYearOf(q.end);
      fyEnd = last;
    }
    const prevEnd = fyEnds.filter((e) => e < q.end).pop();
    const n = prevEnd ? Math.min(4, Math.max(1, Math.round(daysBetween(prevEnd, q.end) / 91))) : 0;
    q.label = n ? `Q${n} FY${fy}` : `Q? FY${fy}`;
  }
  return sorted;
}

/** Latest dei:EntityCommonStockSharesOutstanding (shares on the cover page). */
export function latestSharesOutstanding(facts: CompanyFactsFile, cik: string): Observation | undefined {
  const node = facts.facts?.dei?.EntityCommonStockSharesOutstanding;
  const pts = node?.units?.shares;
  if (!pts?.length) return undefined;
  // Some companies report several share classes on the same date: sum them.
  const latestEnd = pts.reduce((m, p) => (p.end > m ? p.end : m), "");
  const sameDate = pts.filter((p) => p.end === latestEnd);
  const latestFiled = sameDate.reduce((m, p) => (p.filed > m ? p.filed : m), "");
  const rows = sameDate.filter((p) => p.filed === latestFiled);
  const uniq = new Map(rows.map((p) => [`${p.val}`, p]));
  const total = [...uniq.values()].reduce((s, p) => s + p.val, 0);
  const p = rows[0];
  return {
    item: "dilutedShares",
    concept: "dei:EntityCommonStockSharesOutstanding",
    value: total,
    end: p.end,
    form: p.form,
    accession: p.accn,
    filed: p.filed,
    url: filingIndexUrl(cik, p.accn),
    unit: "shares",
  };
}

/** Returns true if the company reports at least one core item in USD. */
export function hasUsdFinancials(facts: CompanyFactsFile): boolean {
  for (const c of [...CONCEPTS.revenue, ...CONCEPTS.netIncome, ...CONCEPTS.totalAssets]) {
    const [t, n] = c.split(":");
    if (facts.facts?.[t]?.[n]?.units?.USD?.length) return true;
  }
  return false;
}

/** Currencies a company reports in, for a clear message when it is not USD. */
export function reportingCurrencies(facts: CompanyFactsFile): string[] {
  const set = new Set<string>();
  for (const c of [...CONCEPTS.revenue, ...CONCEPTS.totalAssets]) {
    const [t, n] = c.split(":");
    for (const u of Object.keys(facts.facts?.[t]?.[n]?.units ?? {})) set.add(u);
  }
  return [...set];
}
