import { translatedBorrowings, type Support } from "../sec/supplement";
import { consecutive } from "./periods";
import type { FactStore } from "../facts";
import type { CompanyFactsFile } from "../sec/edgar";
import {
  filingBalance,
  annualSeries,
  issuerCalendar,
  currencyCoverage,
  adjacent,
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
  consolidatedProfit: "Consolidated profit including outside interests",
  basicIncome: "Income available to common shareholders (basic)",
  outsideProfit: "Profit attributable to noncontrolling interests",
  netInterest: "Net interest income",
  nonInterest: "Noninterest income",
  epsDiluted: "Diluted EPS",
  operatingCashFlow: "Operating cash flow",
  capex: "Capital expenditure",
  researchAndDevelopment: "R&D expense",
  dilutedShares: "Diluted weighted shares",
  totalAssets: "Total assets",
  totalLiabilities: "Total liabilities",
  equity: "Shareholders' equity",
  consolidatedEquity: "Equity including noncontrolling interests",
  dividendPerShare: "Common dividend declared per share",
  dilutedIncome: "Net income available to diluted common shares",
  liabilitiesAndEquity: "Total liabilities and equity",
  currentAssets: "Current assets",
  currentLiabilities: "Current liabilities",
  cash: "Cash and equivalents",
  longTermDebt: "Noncurrent term debt",
  currentDebt: "Current term debt",
  shortBorrowings: "Short-term borrowings",
  interestPaid: "Cash interest paid",
  issuance: "Common stock issuance proceeds",
};

const unitOf = (item: LineItem): Unit =>
  item === "epsDiluted" ? "USD/share" : item === "dilutedShares" ? "shares" : "USD";

export function addObservation(
  store: FactStore,
  ticker: string,
  obs: Observation,
  period: string,
  keyPrefix = "",
): Fact {
  const pair = (obs as QuarterObs).operands;
  if (pair) {
    const [full, nine] = pair;
    const year = [...store.all()].find(
      (f) =>
        f.key.startsWith(keyPrefix + ticker + "." + obs.item + ".FY") &&
        f.source.end === full.end &&
        f.source.concept === full.concept &&
        f.value === full.value,
    );
    const inputs = [
      year ?? addObservation(store, ticker, full, "Year to " + full.end, keyPrefix),
      addObservation(store, ticker, nine, "Nine months to " + nine.end, keyPrefix),
    ];
    const q = store.addComputed(
      `${keyPrefix}${ticker}.${obs.item}.${period}`,
      LABELS[obs.item],
      obs.value,
      unitOf(obs.item),
      "Fiscal year minus first nine months",
      inputs,
      period,
      { start: obs.start, end: obs.end },
    )!;
    return q;
  }
  return store.add(
    `${keyPrefix}${ticker}.${obs.item}.${period}`,
    obs.concept === "us-gaap:LongTermDebtAndCapitalLeaseObligations"
      ? "Noncurrent debt including lease obligations"
      : LABELS[obs.item],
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
      start: obs.start,
      end: obs.end,
      selection: obs.selection,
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
  "currentDebt",
  "shortBorrowings",
  "interestPaid",
  "issuance",
];

export interface Financials {
  referenceOnly?: boolean;
  interimEnd?: string;
  warnings: string[];
  annual: AnnualRow[];
  latestBalance?: {
    end: string;
    cash?: Fact;
    longTermDebt?: Fact;
    currentDebt?: Fact;
    shortBorrowings?: Fact;
    presentedCurrent?: Fact;
  };
  quarters: { revenue: QuarterObs[]; netIncome: QuarterObs[] };
  ttm: { revenue?: Fact; netIncome?: Fact };
  sharesOutstanding?: Fact;
  security?: "bank" | "insurance" | "equivalent" | "ads";
  adsPriceEligible?: boolean;
  staleAnnual?: boolean;
  commonListing?: boolean;
  perShareEligible?: boolean;
  preferPayout?: boolean;
  bookEligible?: boolean;
  financingInterest?: Fact;
  dividend?: Fact;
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
  opts: { years?: number; keyPrefix?: string; quarterly?: boolean; document?: Support; sic?: string } = {},
): Financials {
  const years = opts.years ?? 6;
  const kp = opts.keyPrefix ?? "";
  const warnings: string[] = [];
  const calendar = issuerCalendar(facts, warnings);
  const currencies = currencyCoverage(facts);
  const series = new Map<LineItem, Map<number, Observation>>();
  for (const item of [...ROW_ITEMS, "liabilitiesAndEquity" as LineItem, "consolidatedEquity" as LineItem])
    series.set(item, annualSeries(facts, item, cik, warnings, calendar));

  // Keep operand-level citations. Consolidated profit alone is not a
  // substitute for profit belonging to the parent company.
  const derived = new Map<string, [Observation, Observation]>();
  const combine = (metric: "netIncome" | "revenue", left: LineItem, right: LineItem, sign: number) => {
    const a = annualSeries(facts, left, cik, [], calendar),
      b = annualSeries(facts, right, cik, [], calendar);
    const target = series.get(metric)!;
    for (const [fy, x] of a) {
      const y = b.get(fy);
      const reported = target.get(fy);
      const component =
        metric === "revenue" &&
        reported?.concept.startsWith("us-gaap:RevenueFromContractWithCustomer") &&
        reported.accession === x.accession;
      if (
        (reported && !component) ||
        !y ||
        !x.start ||
        x.start !== y.start ||
        x.end !== y.end ||
        x.accession !== y.accession ||
        x.unit !== "USD" ||
        y.unit !== "USD" ||
        warnings.some((w) => w.startsWith("Review " + metric + " ending " + x.end))
      )
        continue;
      const value = x.value + sign * y.value;
      if (!Number.isFinite(value)) continue;
      target.set(fy, { ...x, item: metric, value });
      derived.set(metric + fy, [x, y]);
    }
  };
  combine("netIncome", "consolidatedProfit", "outsideProfit", -1);
  if (/^60/.test(opts.sic ?? "") || ["6211", "6199"].includes(opts.sic ?? ""))
    combine("revenue", "netInterest", "nonInterest", 1);
  const allYears = new Set<number>();
  for (const fy of series.get("revenue")!.keys()) allYears.add(fy);
  for (const fy of series.get("netIncome")!.keys()) allYears.add(fy);
  const fys = [...allYears]
    .sort((a, b) => a - b)
    .slice(-years)
    .filter((fy) => {
      const ref = series.get("revenue")!.get(fy) ?? series.get("netIncome")!.get(fy)!;
      const units = currencies.get(ref.end);
      if (units && (units.size !== 1 || !units.has("USD"))) {
        warnings.push("Currency conflict at " + ref.end + ". Comparison excluded.");
        return false;
      }
      if (!calendar.has(ref.end) && !ref.end.endsWith("-12-31"))
        warnings.push("FY" + fy + " is an estimate from " + ref.end + ". Issuer label unavailable.");
      return true;
    });

  const alternateIncome = (["consolidatedProfit", "basicIncome"] as const).map((k) =>
    annualSeries(facts, k, cik, [], calendar),
  );
  const dilutedIncome = annualSeries(facts, "dilutedIncome", cik, [], calendar);
  const annual: AnnualRow[] = fys.map((fy) => {
    const anchor = series.get("revenue")!.get(fy) ?? series.get("netIncome")!.get(fy)!;
    const row: AnnualRow = {
      fy,
      periodStart: anchor.start,
      periodEnd: anchor.end,
      factIds: {},
    };
    for (const item of ROW_ITEMS) {
      const obs = series.get(item)!.get(fy);
      if (!obs) continue;
      if (obs.end !== anchor.end || (obs.start && anchor.start !== obs.start)) {
        warnings.push(`Period mismatch for ${item} in FY${fy}. Excluded.`);
        continue;
      }
      const pair = derived.get(item + fy);
      const f = pair
        ? store.addComputed(
            `${kp}${ticker}.${item}.FY${fy}`,
            LABELS[item],
            obs.value,
            "USD",
            item === "netIncome"
              ? "Consolidated profit less noncontrolling interests"
              : "Net interest income plus noninterest income",
            pair.map((x) => addObservation(store, ticker, x, `FY${fy}`, kp)),
            `FY${fy}`,
            { start: obs.start, end: obs.end },
          )!
        : addObservation(store, ticker, obs, `FY${fy}`, kp);
      (row as unknown as Record<string, number>)[item] = obs.value;
      row.factIds[item as keyof AnnualRow["factIds"]] = f.id;
      if (!row.periodEnd || obs.end > row.periodEnd) row.periodEnd = obs.end;
    }
    if (row.netIncome === undefined) {
      // Keep alternative profit definitions separate from parent income
      // and out of parent margins, EPS and growth.
      for (const series of alternateIncome) {
        const x = series.get(fy);
        if (!x || x.start !== row.periodStart || x.end !== row.periodEnd) continue;
        const field = x.item === "consolidatedProfit" ? "consolidatedProfit" : "basicIncome";
        const fact = addObservation(store, ticker, x, "FY" + fy, kp);
        row[field] = x.value;
        row.factIds[field] = fact.id;
      }
    }
    // Use the diluted common numerator, never consolidated net income
    // or basic EPS. The denominator must be from the very same filing.
    const numerator = dilutedIncome.get(fy),
      denominator = series.get("dilutedShares")?.get(fy);
    if (
      !row.factIds.epsDiluted &&
      row.factIds.dilutedShares &&
      numerator &&
      denominator &&
      denominator.value > 0 &&
      numerator.start &&
      numerator.start === row.periodStart &&
      numerator.end === row.periodEnd &&
      denominator.start === numerator.start &&
      denominator.accession === numerator.accession &&
      !warnings.some((s) => s.startsWith("Review epsDiluted ending " + row.periodEnd))
    ) {
      const income = addObservation(store, ticker, numerator, "FY" + fy, kp);
      const eps = store.addComputed(
        `${kp}${ticker}.epsDiluted.FY${fy}`,
        "Diluted EPS from filed components",
        numerator.value / denominator.value,
        "USD/share",
        "Income available to diluted common stockholders / weighted-average diluted shares. Filed components may be rounded.",
        [income, row.factIds.dilutedShares],
        "FY" + fy,
        { start: numerator.start, end: numerator.end },
      );
      if (eps && typeof eps.value === "number") {
        row.epsDiluted = eps.value;
        row.factIds.epsDiluted = eps.id;
      }
    }
    if (row.longTermDebt === undefined && +facts.cik === 1046179 && ticker === "TSM" && opts.document) {
      const bonds = translatedBorrowings(
        opts.document,
        store,
        `${kp}${ticker}.longTermDebt.FY${fy}`,
        anchor.end,
        `FY${fy}`,
      );
      if (bonds && typeof bonds.value === "number") {
        row.longTermDebt = bonds.value;
        row.factIds.longTermDebt = bonds.id;
      }
    }
    // Derive gross profit and liabilities when they are not tagged directly.
    if (
      !isNum(row.grossProfit) &&
      !series.get("revenue")!.get(fy)?.includesOtherIncome &&
      isNum(row.revenue) &&
      isNum(row.costOfRevenue)
    ) {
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
    const allEquity = series.get("consolidatedEquity")!.get(fy);
    const temporary = [
      "RedeemableNoncontrollingInterestEquityCarryingAmount",
      "TemporaryEquityCarryingAmount",
    ].some((k) =>
      facts.facts["us-gaap"]?.[k]?.units.USD?.some((p) => p.end === row.periodEnd && p.val !== 0),
    );
    if (
      !isNum(row.totalLiabilities) &&
      !temporary &&
      le &&
      le.end === row.periodEnd &&
      isNum(row.equity) &&
      (!allEquity || allEquity.end === le.end)
    ) {
      const leFact = addObservation(store, ticker, le, `FY${fy}`, kp);
      const equityFact = allEquity
        ? addObservation(store, ticker, allEquity, `FY${fy}`, kp)
        : store.get(row.factIds.equity!);
      row.totalLiabilities = le.value - (allEquity?.value ?? row.equity);
      const f = store.addComputed(
        `${kp}${ticker}.totalLiabilities.FY${fy}`,
        "Total liabilities (liabilities and equity minus equity)",
        row.totalLiabilities,
        "USD",
        "liabilitiesAndEquity - equity",
        [leFact, equityFact],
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

  for (let i = 1; i < annual.length; i++)
    if (!consecutive(annual[i - 1], annual[i]))
      warnings.push("No adjacent annual comparison for FY" + annual[i].fy + ".");
  const quarters = {
    revenue:
      opts.quarterly === false
        ? []
        : quarterlySeries(facts, "revenue", cik, warnings).filter((q) => currencies.get(q.end)?.size === 1),
    netIncome:
      opts.quarterly === false
        ? []
        : quarterlySeries(facts, "netIncome", cik, warnings).filter((q) => currencies.get(q.end)?.size === 1),
  };

  const ttm: Financials["ttm"] = {};
  for (const item of ["revenue", "netIncome"] as const) {
    const qs = quarters[item];
    const t = trailingFour(qs.map((q) => ({ end: q.end, value: q.value })));
    const lastAnnualEnd = annual[annual.length - 1]?.periodEnd ?? "";
    if (
      t &&
      t.ends[3] > lastAnnualEnd &&
      qs.slice(-4).every((q, i, a) => !i || adjacent(a[i - 1].end, q.start!))
    ) {
      const inputs = qs
        .slice(-4)
        .map((q) => addObservation(store, ticker, q, q.label + (q.derived ? " (derived)" : ""), kp));
      ttm[item] = store.addComputed(
        `${kp}${ticker}.${item}.TTM`,
        `${LABELS[item]}, trailing twelve months`,
        t.value,
        "USD",
        "sum of the last four quarters",
        inputs,
        `TTM to ${t.ends[3]}`,
        { start: qs.at(-4)?.start, end: t.ends[3] },
      );
    }
  }

  const so = latestSharesOutstanding(facts, cik);
  const sharesOutstanding = so
    ? store.add(
        `${kp}${ticker}.sharesOutstanding`,
        "Shares outstanding (cover page)",
        so.value,
        "shares",
        {
          kind: "sec-xbrl",
          provider: "SEC EDGAR (XBRL)",
          title: `${so.form} filed ${so.filed}`,
          url: so.url,
          form: so.form,
          accession: so.accession,
          filed: so.filed,
          concept: so.concept,
          end: so.end,
        },
        `as of ${so.end}`,
      )
    : undefined;

  const quarterRows: QuarterRow[] = [];
  if (!kp) {
    const ends = [...new Set([...quarters.revenue, ...quarters.netIncome].map((q) => q.end))]
      .sort()
      .slice(-8);
    for (const end of ends) {
      const r = quarters.revenue.find((q) => q.end === end);
      const n = quarters.netIncome.find((q) => q.end === end);
      const label = (r ?? n)!.label;
      const period = (q: QuarterObs) => q.label + (q.derived ? " (derived)" : "");
      const rf = r ? addObservation(store, ticker, r, period(r), kp) : undefined;
      const nf = n ? addObservation(store, ticker, n, period(n), kp) : undefined;
      quarterRows.push({
        label,
        end,
        revenue: r?.value,
        netIncome: n?.value,
        derived: Boolean(r?.derived || n?.derived),
        derivedItems: (["revenue", "netIncome"] as const).filter((k) =>
          k === "revenue" ? r?.derived : n?.derived,
        ),
        factIds: { revenue: rf?.id, netIncome: nf?.id },
      });
    }
  }

  if (
    annual.at(-1)?.periodEnd &&
    [...currencies.keys()].some(
      (end) => end > annual.at(-1)!.periodEnd && currencies.get(end)?.has("USD") === false,
    )
  )
    warnings.push("A newer currency is unavailable for comparison.");
  const latestBalance = balanceAtLatestFiling(facts, ticker, cik, kp, store, annual.at(-1), warnings);
  return {
    warnings: [...new Set(warnings)].filter((w) => {
      const conflict = w.match(/^Review \w+ ending (\d{4}-\d{2}-\d{2})/);
      return !conflict || !annual[0] || conflict[1] >= annual[0].periodEnd;
    }),
    latestBalance,
    annual,
    quarters,
    ttm,
    sharesOutstanding,
    ratios: computeRatios(annual, ticker, store, kp),
    quarterRows,
  };
}

function balanceAtLatestFiling(
  file: CompanyFactsFile,
  ticker: string,
  cik: string,
  kp: string,
  store: FactStore,
  latest: AnnualRow | undefined,
  warnings: string[],
) {
  if (!latest) return;
  const { end, items } = filingBalance(file, cik, latest.periodEnd, warnings);
  const balance: NonNullable<Financials["latestBalance"]> = { end };
  for (const k of ["cash", "longTermDebt", "currentDebt", "shortBorrowings"] as const) {
    const item = items[k];
    if (item)
      balance[k] = addObservation(
        store,
        ticker,
        item,
        end === latest.periodEnd ? "FY" + latest.fy : "As of " + end,
        kp,
      );
  }
  return balance;
}

/** Ratios for the latest fiscal year, each stored as a computed fact. */
export function computeRatios(
  annual: AnnualRow[],
  ticker: string,
  store: FactStore,
  kp = "",
): Record<string, Fact | undefined> {
  const out: Record<string, Fact | undefined> = {};
  const cur = annual[annual.length - 1];
  const prev = consecutive(annual.at(-2), cur) ? annual.at(-2) : undefined;
  if (!cur) return out;
  const p = `FY${cur.fy}`;
  const k = (name: string) => `${kp}${ticker}.ratio.${name}.${p}`;
  const id = cur.factIds;

  out.revenueGrowth = store.addComputed(
    k("revenueGrowth"),
    "Revenue growth, year on year",
    growth(cur.revenue, prev?.revenue),
    "percent",
    "(revenue - prior revenue) / |prior revenue|",
    [id.revenue, prev?.factIds.revenue],
    p,
  );
  const first = annual.find((r) => isNum(r.revenue));
  if (first && first.fy < cur.fy) {
    const yrs = cur.fy - first.fy;
    out.revenueCagr = store.addComputed(
      k("revenueCagr"),
      `Revenue CAGR over ${yrs} years`,
      cagr(cur.revenue, first.revenue, yrs),
      "percent",
      `(revenue / revenue ${yrs} years earlier)^(1/${yrs}) - 1`,
      [id.revenue, first.factIds.revenue],
      `FY${first.fy} to FY${cur.fy}`,
    );
  }
  out.netIncomeGrowth = store.addComputed(
    k("netIncomeGrowth"),
    "Net income growth, year on year",
    growth(cur.netIncome, prev?.netIncome),
    "percent",
    "(net income - prior net income) / |prior net income|",
    [id.netIncome, prev?.factIds.netIncome],
    p,
  );
  out.epsGrowth = store.addComputed(
    k("epsGrowth"),
    "Diluted EPS growth, year on year",
    growth(cur.epsDiluted, prev?.epsDiluted),
    "percent",
    "(EPS - prior EPS) / |prior EPS|",
    [id.epsDiluted, prev?.factIds.epsDiluted],
    p,
  );
  // Compute once for every year so the statement table and summary share references.
  for (const row of annual) {
    const period = "FY" + row.fy;
    for (const [key, metric, title, numerator] of [
      ["grossMargin", "grossProfit", "Gross margin", "gross profit"],
      ["operatingMargin", "operatingIncome", "Operating margin", "operating income"],
      ["netMargin", "netIncome", "Net margin", "net income"],
    ] as const) {
      const f = store.addComputed(
        kp + ticker + ".ratio." + key + "." + period,
        title,
        safeDiv(row[metric], row.revenue),
        "percent",
        numerator + " / revenue",
        [row.factIds[metric], row.factIds.revenue],
        period,
      );
      if (cur === row) out[key] = f;
    }
  }
  out.fcfMargin = store.addComputed(
    k("fcfMargin"),
    "Free cash flow margin",
    safeDiv(cur.freeCashFlow, cur.revenue),
    "percent",
    "free cash flow / revenue",
    [id.freeCashFlow, id.revenue],
    p,
  );
  out.rdIntensity = store.addComputed(
    k("rdIntensity"),
    "R&D as a share of revenue",
    safeDiv(cur.researchAndDevelopment, cur.revenue),
    "percent",
    "R&D expense / revenue",
    [id.researchAndDevelopment, id.revenue],
    p,
  );
  out.roe = store.addComputed(
    k("roe"),
    "Return on average equity",
    returnOnAverage(cur.netIncome, cur.equity, prev?.equity),
    "percent",
    "net income / average of opening and closing equity",
    [id.netIncome, id.equity, prev?.factIds.equity],
    p,
  );
  out.roa = store.addComputed(
    k("roa"),
    "Return on average assets",
    returnOnAverage(cur.netIncome, cur.totalAssets, prev?.totalAssets),
    "percent",
    "net income / average of opening and closing total assets",
    [id.netIncome, id.totalAssets, prev?.factIds.totalAssets],
    p,
  );
  out.currentRatio = store.addComputed(
    k("currentRatio"),
    "Current ratio",
    safeDiv(cur.currentAssets, cur.currentLiabilities),
    "ratio",
    "current assets / current liabilities",
    [id.currentAssets, id.currentLiabilities],
    p,
  );
  out.debtToEquity = store.addComputed(
    k("debtToEquity"),
    "Long-term debt to equity",
    safeDiv(cur.longTermDebt, cur.equity),
    "ratio",
    "long-term debt / shareholders' equity",
    [id.longTermDebt, id.equity],
    p,
  );
  if (prev) {
    const pp = `FY${prev.fy}`;
    const kPrev = (name: string) => `${kp}${ticker}.ratio.${name}.${pp}`;
    const opPrev = store.getByKey(kPrev("operatingMargin"));
    const gmPrev = store.getByKey(kPrev("grossMargin"));
    const diff = (a?: Fact, b?: Fact) => (a && b ? (a.value as number) - (b.value as number) : undefined);
    out.operatingMarginChange = store.addComputed(
      k("operatingMarginChange"),
      "Change in operating margin (percentage points)",
      diff(out.operatingMargin, opPrev),
      "percent",
      "operating margin - prior operating margin",
      [out.operatingMargin, opPrev],
      `FY${prev.fy} to FY${cur.fy}`,
    );
    out.grossMarginChange = store.addComputed(
      k("grossMarginChange"),
      "Change in gross margin (percentage points)",
      diff(out.grossMargin, gmPrev),
      "percent",
      "gross margin - prior gross margin",
      [out.grossMargin, gmPrev],
      `FY${prev.fy} to FY${cur.fy}`,
    );
  }
  out.liabilitiesToAssets = store.addComputed(
    k("liabilitiesToAssets"),
    "Liabilities to assets",
    safeDiv(cur.totalLiabilities, cur.totalAssets),
    "percent",
    "total liabilities / total assets",
    [id.totalLiabilities, id.totalAssets],
    p,
  );
  return out;
}
