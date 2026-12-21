import { daysBetween } from "../finance/periods";
export { daysBetween, adjacent } from "../finance/periods";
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
    "ifrs-full:Revenue",
    "ifrs-full:RevenueFromContractsWithCustomers",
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
    "ifrs-full:ProfitLossAttributableToOwnersOfParent",
    "ifrs-full:ProfitLoss",
  ],
  dividendPerShare: ["us-gaap:CommonStockDividendsPerShareDeclared"],
  dilutedIncome: ["us-gaap:NetIncomeLossAvailableToCommonStockholdersDiluted"],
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
  researchAndDevelopment: [
    "us-gaap:ResearchAndDevelopmentExpense",
    "ifrs-full:ResearchAndDevelopmentExpense",
  ],
  dilutedShares: ["us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding"],
  totalAssets: ["us-gaap:Assets", "ifrs-full:Assets"],
  totalLiabilities: ["us-gaap:Liabilities", "ifrs-full:Liabilities"],
  equity: ["us-gaap:StockholdersEquity", "ifrs-full:EquityAttributableToOwnersOfParent", "ifrs-full:Equity"],
  consolidatedEquity: ["us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
  liabilitiesAndEquity: ["us-gaap:LiabilitiesAndStockholdersEquity", "ifrs-full:EquityAndLiabilities"],
  currentAssets: ["us-gaap:AssetsCurrent", "ifrs-full:CurrentAssets"],
  currentLiabilities: ["us-gaap:LiabilitiesCurrent", "ifrs-full:CurrentLiabilities"],
  cash: ["us-gaap:CashAndCashEquivalentsAtCarryingValue", "ifrs-full:CashAndCashEquivalents"],
  longTermDebt: ["us-gaap:LongTermDebtNoncurrent"],
  currentDebt: ["us-gaap:LongTermDebtCurrent"],
  shortBorrowings: ["us-gaap:ShortTermBorrowings", "us-gaap:CommercialPaper"],
  interestPaid: ["us-gaap:InterestPaidNet", "us-gaap:InterestPaid"],
  issuance: ["us-gaap:ProceedsFromIssuanceOfCommonStock"],
} as const;

export type LineItem = keyof typeof CONCEPTS;

/** Balance sheet items are measured at a point in time; the rest over a period. */
export const INSTANT_ITEMS = new Set<LineItem>([
  "totalAssets",
  "totalLiabilities",
  "equity",
  "liabilitiesAndEquity",
  "consolidatedEquity",
  "currentAssets",
  "currentLiabilities",
  "cash",
  "longTermDebt",
  "currentDebt",
  "shortBorrowings",
]);

const ANNUAL_FORMS = new Set(["10-K", "10-K/A", "20-F", "20-F/A", "40-F", "40-F/A", "10-KT"]);
const QUARTER_FORMS = new Set(["10-Q", "10-Q/A"]);

export interface Observation {
  selection?: string;
  includesOtherIncome?: boolean;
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

/** Fiscal year label from a period end date (52/53-week years ending in early January belong to the prior year). */
export function fiscalYearOf(end: string, reported?: number): number {
  if (reported && Number.isInteger(reported)) return reported;
  const d = new Date(end + "T00:00:00Z");
  const y = d.getUTCFullYear();
  return d.getUTCMonth() === 0 && d.getUTCDate() <= 10 ? y - 1 : y;
}

function pointsFor(
  facts: CompanyFactsFile,
  concept: string,
  preferUnits: string[],
): { unit: string; points: XbrlPoint[] } | undefined {
  const [taxonomy, name] = concept.split(":");
  const node = facts.facts?.[taxonomy]?.[name];
  if (!node) return undefined;
  for (const u of preferUnits) {
    if (node.units[u]?.length) return { unit: u, points: node.units[u] };
  }
  return undefined;
}

function unitsFor(item: LineItem): string[] {
  if (item === "epsDiluted" || item === "dividendPerShare") return ["USD/shares"];
  if (item === "dilutedShares") return ["shares"];
  return ["USD"];
}

// fy describes the filing, including its comparative periods. Bind it only
// to that filing's own year end. Never stamp comparative values with its FY.
export function issuerCalendar(facts: CompanyFactsFile) {
  const labels = new Map<string, number>();
  for (const c of [...CONCEPTS.revenue, ...CONCEPTS.netIncome, ...CONCEPTS.totalAssets]) {
    for (const p of pointsFor(facts, c, ["USD"])?.points ?? []) {
      const lag = daysBetween(p.end, p.filed);
      if (
        ANNUAL_FORMS.has(p.form) &&
        p.form !== "10-KT" &&
        p.fy &&
        lag >= 0 &&
        lag < 190 &&
        Math.abs(+p.end.slice(0, 4) - p.fy) <= 1 &&
        (!p.start || daysBetween(p.start, p.end) >= 340)
      )
        labels.set(p.end, +p.fy);
    }
  }
  return labels;
}

function choose(item: LineItem, group: Observation[], warnings: string[]) {
  // Totals may supersede historical aliases. Component amounts and
  // differently scoped earnings are not interchangeable with totals.
  const rank = (o: Observation) => (/GoodsNet|ContinuingOperations/.test(o.concept) ? 1 : 0);
  // When total revenue and contract sales are separately tagged in
  // the same filing, the latter may exclude membership or other income.
  const separateSales = group.filter(
    (o) =>
      item === "revenue" &&
      o.concept === "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax" &&
      group.some(
        (total) =>
          total.concept === "us-gaap:Revenues" &&
          total.accession === o.accession &&
          total.start === o.start &&
          total.end === o.end &&
          total.value > o.value,
      ),
  );
  const prefer = group
    .filter(
      (o) =>
        !(
          item === "interestPaid" &&
          o.concept === "us-gaap:InterestPaidNet" &&
          group.some(
            (p) =>
              p.concept === "us-gaap:InterestPaid" &&
              p.accession === o.accession &&
              p.start === o.start &&
              p.end === o.end,
          )
        ),
    )
    .filter((o) => !separateSales.includes(o))
    .filter(
      (o) =>
        item !== "shortBorrowings" ||
        !group.some((g) => g.concept.endsWith(":ShortTermBorrowings")) ||
        o.concept.endsWith(":ShortTermBorrowings"),
    );
  prefer.sort((a, b) => rank(a) - rank(b) || b.filed.localeCompare(a.filed));
  const best = prefer[0];
  const incompatible =
    rank(best) > 0 ||
    prefer.some(
      (o) =>
        o.start !== best.start ||
        o.end !== best.end ||
        (o.value !== best.value &&
          (o.filed === best.filed ||
            rank(o) !== rank(best) ||
            o.concept.split(":")[0] !== best.concept.split(":")[0] ||
            (o.concept !== best.concept &&
              (item !== "revenue" || /IncludingAssessedTax/.test(o.concept + best.concept))))),
    );
  if (incompatible) {
    warnings.push(
      `Review ${item} ending ${best.end} — incompatible observations (${prefer.map((o) => o.concept + " " + o.value).join(", ")}). Amount withheld.`,
    );
    return;
  }
  if (group.length > 1)
    best.selection =
      "Selected latest comparable filing and preferred aggregate. Candidates: " +
      group.map((o) => o.concept + " " + o.filed + " " + o.value + " (" + o.accession + ")").join(", ");
  if (separateSales.some((s) => s.accession === best.accession)) {
    best.includesOtherIncome = true;
    best.selection = "Total revenue includes amounts outside contract sales. " + best.selection;
  }
  return best;
}

function toObservation(
  item: LineItem,
  concept: string,
  unit: string,
  p: XbrlPoint,
  cik: string,
): Observation {
  return {
    item,
    concept,
    value: p.val,
    start: p.start,
    end: p.end,
    form: p.form,
    accession: p.accn,
    filed: p.filed,
    url: filingIndexUrl(p.sourceCik ?? cik, p.accn),
    unit,
  };
}

/**
 * Annual observations for one line item, keyed by fiscal year.
 * Flows need a ~1 year duration; instants need to come from an annual report.
 */
export function annualSeries(
  facts: CompanyFactsFile,
  item: LineItem,
  cik: string,
  warnings: string[] = [],
  calendar = issuerCalendar(facts),
): Map<number, Observation> {
  const out = new Map<number, Observation>();
  const groups = new Map<number, Observation[]>();
  const concepts: string[] = [...CONCEPTS[item]];
  // The filed noncurrent line includes lease obligations for these
  // issuers. Do not use a broader debt tag as an enterprise bridge.
  if (item === "longTermDebt" && [21344, 27419, 34088, 2115436].includes(+facts.cik))
    concepts.push("us-gaap:LongTermDebtAndCapitalLeaseObligations");
  if (item === "cash" && +facts.cik === 27419)
    concepts.push("us-gaap:CashCashEquivalentsAndShortTermInvestments");
  for (const concept of concepts) {
    const found = pointsFor(facts, concept, unitsFor(item));
    if (!found) continue;
    for (const p of found.points) {
      if (!ANNUAL_FORMS.has(p.form) || p.form === "10-KT" || !Number.isFinite(p.val)) continue;
      if (concept === "us-gaap:CashCashEquivalentsAndShortTermInvestments") {
        const match = facts.facts[
          "us-gaap"
        ]?.CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents?.units.USD?.filter(
          (r) => r.accn === p.accn && r.end === p.end && !r.start,
        );
        if (!match?.length || !match.every((r) => r.val === p.val)) continue;
      }
      const days = p.start ? daysBetween(p.start, p.end) : 0;
      if (INSTANT_ITEMS.has(item) ? !!p.start : !(days >= 340 && days <= 380)) continue;
      const fy = fiscalYearOf(p.end, calendar.get(p.end));
      const list = groups.get(fy) ?? [];
      list.push(toObservation(item, concept, found.unit, p, cik));
      groups.set(fy, list);
    }
  }
  for (const [fy, group] of groups) {
    const selected = choose(item, group, warnings);
    if (selected) out.set(fy, selected);
  }
  return out;
}

export interface QuarterObs extends Observation {
  label: string;
  derived?: boolean;
  operands?: [Observation, Observation];
}

/**
 * Discrete quarterly values for a flow item. Q4 is rarely reported on its
 * own, so it is derived as the fiscal year total minus the first nine months.
 */
export function quarterlySeries(
  facts: CompanyFactsFile,
  item: LineItem,
  cik: string,
  warnings: string[] = [],
): QuarterObs[] {
  if (INSTANT_ITEMS.has(item)) return [];
  const annual = annualSeries(facts, item, cik);
  const groups = new Map<string, Observation[]>();
  const quarters = new Map<string, QuarterObs>();
  const nineMonths = new Map<string, Observation>();

  for (const concept of CONCEPTS[item]) {
    const found = pointsFor(facts, concept, unitsFor(item));
    if (!found) continue;
    const qs = found.points.filter((p) => p.start && (QUARTER_FORMS.has(p.form) || ANNUAL_FORMS.has(p.form)));
    for (const p of qs) {
      const d = daysBetween(p.start!, p.end);
      if (!Number.isFinite(p.val) || p.form === "10-KT") continue;
      const key = (d >= 80 && d <= 100 ? "Q" : d >= 260 && d <= 285 ? "M" : "") + p.end;
      if (!/^[QM]/.test(key)) continue;
      const list = groups.get(key) ?? [];
      list.push(toObservation(item, concept, found.unit, p, cik));
      groups.set(key, list);
    }
  }
  for (const [key, list] of groups) {
    const obs = choose(item, list, warnings);
    if (!obs) continue;
    if (key.startsWith("Q")) quarters.set(obs.end, { ...obs, label: "" });
    else nineMonths.set(obs.end, obs);
  }

  // Derive Q4 = FY - 9M where the 9M period starts on the same day as the year.
  for (const [, fy] of annual) {
    if (groups.has("Q" + fy.end) || !fy.start) continue;
    const nine = [...nineMonths.values()].find((n) => n.start === fy.start);
    if (
      !nine ||
      nine.concept !== fy.concept ||
      daysBetween(nine.end, fy.end) < 80 ||
      daysBetween(nine.end, fy.end) > 101 ||
      item === "epsDiluted"
    )
      continue; // EPS does not subtract cleanly.
    quarters.set(fy.end, {
      ...fy,
      value: fy.value - nine.value,
      start: new Date(Date.parse(nine.end) + DAY).toISOString().slice(0, 10),
      operands: [fy, nine],
      derived: true,
      label: "",
    });
  }

  const sorted = [...quarters.values()].sort((a, b) => a.end.localeCompare(b.end));
  // Label quarters relative to the fiscal year they fall in.
  for (const q of sorted) {
    const period = [...annual].find(([, o]) => o.start && o.start <= q.start! && o.end >= q.end);
    const prev = [...annual]
      .filter(([, o]) => o.end < q.end)
      .sort((a, b) => b[1].end.localeCompare(a[1].end))[0];
    const elapsed = prev ? daysBetween(prev[1].end, q.end) : Infinity;
    if (period)
      q.label = `Q${Math.min(4, Math.max(1, Math.round((daysBetween(period[1].start!, q.end) + 1) / 91)))} FY${period[0]}`;
    else if (prev && elapsed <= 375) q.label = `Q${Math.max(1, Math.round(elapsed / 91))} FY${prev[0] + 1}`;
    else q.label = "Quarter ended " + q.end;
  }
  return sorted;
}

/** Latest dei:EntityCommonStockSharesOutstanding (shares on the cover page). */
export function latestSharesOutstanding(facts: CompanyFactsFile, cik: string): Observation | undefined {
  const node = facts.facts?.dei?.EntityCommonStockSharesOutstanding;
  const pts = node?.units?.shares;
  if (!pts?.length) return undefined;
  // A cover-page sum cannot establish which security the quote represents.
  const latestEnd = pts.reduce((m, p) => (p.end > m ? p.end : m), "");
  const sameDate = pts.filter((p) => p.end === latestEnd);
  const latestFiled = sameDate.reduce((m, p) => (p.filed > m ? p.filed : m), "");
  const rows = sameDate.filter((p) => p.filed === latestFiled);
  if (rows.length !== 1 || !(rows[0].val > 0) || !Number.isFinite(rows[0].val)) return undefined;
  const p = rows[0];
  const total = p.val;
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

export function currencyCoverage(facts: CompanyFactsFile) {
  const periods = new Map<string, Set<string>>();
  for (const concept of [...CONCEPTS.revenue, ...CONCEPTS.netIncome, ...CONCEPTS.totalAssets]) {
    const [t, n] = concept.split(":");
    for (const [unit, points] of Object.entries(facts.facts?.[t]?.[n]?.units ?? {})) {
      if (!/^[A-Z]{3}$/.test(unit)) continue;
      for (const p of points)
        if (ANNUAL_FORMS.has(p.form) || QUARTER_FORMS.has(p.form)) {
          const s = periods.get(p.end) ?? new Set<string>();
          s.add(unit);
          periods.set(p.end, s);
        }
    }
  }
  return periods;
}
export function hasUsdFinancials(facts: CompanyFactsFile) {
  const latest = [...currencyCoverage(facts)].sort(([a], [b]) => b.localeCompare(a))[0];
  return !!latest && latest[1].size === 1 && latest[1].has("USD");
}

export function filingBalance(facts: CompanyFactsFile, cik: string, annualEnd: string, warnings: string[]) {
  let end = annualEnd;
  const items: Partial<Record<LineItem, Observation>> = {};
  for (const name of [...CONCEPTS.totalAssets, ...CONCEPTS.revenue, ...CONCEPTS.netIncome]) {
    for (const p of pointsFor(facts, name, ["USD"])?.points ?? [])
      if (QUARTER_FORMS.has(p.form) && p.end > end) end = p.end;
  }
  for (const k of ["cash", "longTermDebt", "currentDebt", "shortBorrowings"] as const) {
    const list = CONCEPTS[k].flatMap((c) =>
      (pointsFor(facts, c, ["USD"])?.points ?? [])
        .filter(
          (p) =>
            p.end === end &&
            !p.start &&
            Number.isFinite(p.val) &&
            (end === annualEnd ? ANNUAL_FORMS : QUARTER_FORMS).has(p.form),
        )
        .map((p) => toObservation(k, c, "USD", p, cik)),
    );
    if (list.length) items[k] = choose(k, list, warnings);
  }
  return { items, end };
}

/** An issuer with quarterly forms and no annual filing under this CIK can
 * provide a dated snapshot only. A missing annual metric is not enough. */
export function interimEnd(file: CompanyFactsFile) {
  let end = "";
  for (const item of Object.values(file.facts?.["us-gaap"] ?? {})) {
    for (const row of item.units.USD ?? []) {
      if (ANNUAL_FORMS.has(row.form)) return;
      if (QUARTER_FORMS.has(row.form) && row.end > end) end = row.end;
    }
  }
  return end || undefined;
}
export function quarterAt(file: CompanyFactsFile, cik: string, item: LineItem, end: string) {
  if (!INSTANT_ITEMS.has(item))
    return quarterlySeries(file, item, cik).find((q) => q.end === end && !q.derived);
  const values = CONCEPTS[item].flatMap((tag) =>
    (pointsFor(file, tag, ["USD"])?.points ?? [])
      .filter((p) => p.end === end && !p.start && QUARTER_FORMS.has(p.form) && Number.isFinite(p.val))
      .map((p) => toObservation(item, tag, "USD", p, cik)),
  );
  return values.length ? choose(item, values, []) : undefined;
}
