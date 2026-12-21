import { z } from "zod";
import { validEquity, EQUITY_RATES } from "./finance/equity";
import { piotroski } from "./finance/quality";
import { checkNote } from "./checker";
import { consistentStructure } from "./writer/claims";
import type { ResearchReport } from "./types";
import { impliedGrowth, DEFAULT_ASSUMPTIONS } from "./finance/valuation";

const str = z.string().max(2048),
  num = z.number().finite(),
  optional = num.optional(),
  date = z.iso.date();
const id = z.string().regex(/^F[1-9]\d{0,7}$/);
const ids = z.record(z.string().regex(/^[a-zA-Z]\w{0,60}$/), id);
const url = z.union([z.literal(""), z.url({ protocol: /^https$/ })]);
const point = z.object({
  date,
  close: num.positive(),
  adjusted: optional,
  split: optional,
  dividend: optional,
});
const source = z.object({
  kind: z.enum(["sec-xbrl", "sec-filing", "market-data", "news", "computed"]),
  title: str,
  provider: str,
  url: url.optional(),
  form: str.optional(),
  accession: str.optional(),
  filed: date.optional(),
  start: date.optional(),
  end: date.optional(),
  concept: str.optional(),
  selection: z.string().max(16000).optional(),
  formula: str.optional(),
  inputs: z.array(id).max(100).optional(),
  series: z.array(point).max(800).optional(),
});
const fact = z.object({
  id,
  key: str,
  label: str,
  value: z.union([str, num]),
  unit: z.enum(["USD", "USD/share", "shares", "ratio", "percent", "x", "count", "text"]),
  period: str.optional(),
  source,
});
const filing = z.object({
  form: str,
  filed: date,
  reportDate: date.optional(),
  accession: str,
  url,
  description: str.optional(),
});
const ticker = z.string().regex(/^[A-Z0-9.-]{1,20}$/);
const values = { revenue: optional, netIncome: optional };
const annual = z.object({
  ...values,
  fy: num.int(),
  periodEnd: date,
  periodStart: date.optional(),
  factIds: ids,
  operatingIncome: optional,
  consolidatedProfit: optional,
  basicIncome: optional,
  epsDiluted: optional,
  grossProfit: optional,
  costOfRevenue: optional,
  operatingCashFlow: optional,
  capex: optional,
  freeCashFlow: optional,
  totalAssets: optional,
  totalLiabilities: optional,
  equity: optional,
  currentAssets: optional,
  currentLiabilities: optional,
  cash: optional,
  longTermDebt: optional,
  currentDebt: optional,
  shortBorrowings: optional,
  interestPaid: optional,
  issuance: optional,
  researchAndDevelopment: optional,
  dilutedShares: optional,
});
const assumptions = z.object({
  years: num.int().min(1).max(50),
  discountRate: num.min(0.04).max(0.25),
  terminalGrowth: num.min(-0.02).max(0.06),
});
const valuation = z.object({
  fy: num.int(),
  fcf: num.positive(),
  cash: num.nonnegative(),
  debt: num.nonnegative(),
  netCash: num,
  shares: num.positive(),
  price: num.positive(),
  priceDate: date,
  marketCap: num,
  enterpriseValue: num.positive(),
  impliedGrowth: optional,
  suggestedGrowth: num.min(-0.5).max(1).optional(),
  balanceDate: date,
  taxRate: num.min(0).max(1),
  assumptions,
  factIds: ids,
});
const test = z.object({
  key: str,
  group: z.enum(["Profitability", "Leverage and liquidity", "Operating efficiency"]),
  label: str,
  pass: z.boolean().optional(),
  detail: str,
  factIds: z.array(id).max(20),
});
const schema = z.object({
  schemaVersion: z.literal(2).optional(),
  generatorVersion: str.optional(),
  referenceOnly: z.boolean().optional(),
  origin: z.enum(["demo", "live", "unknown"]).optional(),
  runId: str.optional(),
  generatedAt: z.iso.datetime(),
  durationMs: num.nonnegative(),
  profile: z.object({
    ticker,
    cik: z.string().regex(/^\d{1,10}$/),
    name: str,
    exchange: str.optional(),
    sic: str.optional(),
    sicDescription: str.optional(),
    fiscalYearEnd: str.optional(),
    stateOfIncorporation: str.optional(),
    tickers: z.array(str).optional(),
    filings: z.array(filing).max(100),
  }),
  facts: z.array(fact).min(1).max(10000),
  annual: z.array(annual).max(50),
  quarters: z
    .array(
      z.object({
        ...values,
        label: str,
        end: date,
        derived: z.boolean().optional(),
        derivedItems: z.array(z.enum(["revenue", "netIncome"])).optional(),
        factIds: ids,
      }),
    )
    .max(80),
  prices: z.array(point).max(1500),
  peers: z
    .array(
      z.object({
        ticker,
        name: str,
        fy: optional,
        cik: str.optional(),
        reason: str.optional(),
        basis: str.optional(),
        quoteDate: date.optional(),
        earningsEnd: date.optional(),
        salesEnd: date.optional(),
        periodEnd: date.optional(),
        isSubject: z.boolean().optional(),
        ...values,
        marketCap: optional,
        revenueGrowth: optional,
        grossMargin: optional,
        operatingMargin: optional,
        netMargin: optional,
        roe: optional,
        pe: optional,
        ps: optional,
        factIds: ids,
      }),
    )
    .max(40),
  news: z
    .array(
      z.object({
        id: z.string().regex(/^N\d+$/),
        title: str,
        url,
        publisher: str,
        published: str,
        sentiment: z.enum(["positive", "negative", "neutral"]).optional(),
        materiality: z.enum(["high", "medium", "low"]).optional(),
        why: str.optional(),
      }),
    )
    .max(100),
  filings: z.array(filing.extend({ id: z.string().regex(/^S\d+$/) })).max(100),
  note: z.object({
    headline: str,
    writer: z.enum(["template", "llm"]),
    model: str.optional(),
    summary: z.string().max(10000),
    sections: z
      .array(
        z.object({
          id: str,
          title: str,
          paragraphs: z.array(z.object({ text: z.string().max(10000) })).max(80),
        }),
      )
      .max(40),
  }),
  warnings: z.array(str).max(200),
  valuation: valuation.optional(),
  equityModel: z
    .object({
      kind: z.enum(["cash", "ads", "book", "dividend", "earnings"]),
      fy: num.int(),
      base: num.positive(),
      price: num.positive(),
      priceDate: date,
      factIds: z.object({ base: id, price: id }),
      impliedGrowth: optional,
    })
    .optional(),
  bookMultiple: num.min(0.1).max(8).optional(),
  earningsMultiple: num.min(0.1).max(10000).optional(),
  scenario: assumptions.extend({ growth: num.min(-0.5).max(1) }).optional(),
  quality: z
    .object({
      tests: z.array(test).max(9),
      passed: num.int(),
      available: num.int(),
      fy: num.int(),
      scoreFactId: id.optional(),
      cashConversionFactId: id.optional(),
      accrualsFactId: id.optional(),
    })
    .optional(),
});
export const maxBytes = 5 * 1024 * 1024;
function invalid(): never {
  throw Error("This report is incomplete or inconsistent. Please export a fresh JSON file.");
}
export function importReport(raw: unknown): ResearchReport {
  if (!raw || typeof raw !== "object") invalid();
  const legacy = !("schemaVersion" in raw);
  const parsed = schema.safeParse(
    legacy ? { ...raw, valuation: undefined, scenario: undefined, quality: undefined } : raw,
  );
  if (!parsed.success) invalid();
  const data = parsed.data;
  if (data.referenceOnly && data.prices.length) {
    const close = data.prices[0],
      ticker = data.profile.ticker;
    const price = data.facts.find((f) => f.key === ticker + ".price.last");
    if (
      data.prices.length !== 1 ||
      !data.profile.tickers?.includes(ticker) ||
      !price ||
      price.value !== close.close ||
      price.source.end !== close.date ||
      !data.facts.some(
        (f) =>
          f.source.kind === "sec-xbrl" &&
          f.source.form === "10-Q" &&
          f.source.end &&
          f.source.end <= close.date &&
          String(f.value).startsWith("USD "),
      )
    )
      invalid();
  }
  if (
    data.referenceOnly
      ? data.annual.length ||
        data.quarters.length ||
        data.quality ||
        data.valuation ||
        data.peers.length ||
        data.facts.some(
          (f) =>
            f.unit !== "text" &&
            !(
              data.prices.length === 1 &&
              f.source.kind === "market-data" &&
              f.unit === "USD/share" &&
              typeof f.value === "number" &&
              f.value > 0 &&
              [".price.last", ".price.session"].some((s) => f.key === data.profile.ticker + s)
            ),
        )
      : !data.annual.length
  )
    invalid();
  const seen = new Map<string, (typeof data.facts)[number]>(),
    keys = new Set<string>();
  for (const f of data.facts) {
    if (seen.has(f.id) || keys.has(f.key) || (typeof f.value === "string") !== (f.unit === "text")) invalid();
    if (f.source.kind === "computed" && (!f.source.inputs?.length || !f.source.formula)) invalid();
    if (f.source.inputs?.some((i) => !seen.has(i))) invalid();
    seen.set(f.id, f);
    keys.add(f.key);
  }
  for (const list of [data.filings, data.news, data.note.sections])
    if (new Set(list.map((r) => r.id)).size !== list.length) invalid();
  for (const row of [...data.annual, ...data.quarters, ...data.peers]) {
    const fields: Record<string, unknown> = { ...row };
    for (const [k, value] of Object.entries(fields)) {
      if (typeof value !== "number" || k === "fy") continue;
      const linked = seen.get(row.factIds[k]);
      const unit = ["netMargin", "grossMargin", "operatingMargin", "revenueGrowth", "roe"].includes(k)
        ? "percent"
        : k === "pe" || k === "ps"
          ? "x"
          : k === "epsDiluted"
            ? "USD/share"
            : k === "dilutedShares"
              ? "shares"
              : "USD";
      if (!linked || linked.value !== value || linked.unit !== unit) invalid();
      if (!legacy) {
        const prefix =
          "ticker" in row && !row.isSubject ? "peer:" + row.ticker + "." : data.profile.ticker + ".";
        if (!linked.key.startsWith(prefix)) invalid();
        if ("periodStart" in row || ("fy" in row && !("ticker" in row))) {
          if (linked.key !== prefix + k + ".FY" + row.fy) invalid();
        } else if ("end" in row && linked.source.end !== row.end) invalid();
      }
    }
    if (Object.values(row.factIds).some((i) => !seen.has(i))) invalid();
  }
  const quality = data.quality;
  if (quality) {
    const latest = data.annual.at(-1)!;
    const expected = piotroski(latest, data.annual.at(-2));
    if (
      quality.fy !== latest.fy ||
      quality.tests.length !== expected.length ||
      expected.some((test, i) => {
        const given = quality.tests[i];
        return (
          test.key !== given.key ||
          test.group !== given.group ||
          test.pass !== given.pass ||
          test.label !== given.label ||
          test.detail !== given.detail ||
          test.factIds.join() !== given.factIds.join()
        );
      })
    )
      invalid();
    if (
      quality.scoreFactId &&
      (quality.available !== 9 || seen.get(quality.scoreFactId)?.value !== quality.passed)
    )
      invalid();
  }
  if (
    quality &&
    (quality.available !== quality.tests.filter((t) => t.pass !== undefined).length ||
      quality.passed !== quality.tests.filter((t) => t.pass).length ||
      [
        ...quality.tests.flatMap((t) => t.factIds),
        quality.scoreFactId,
        quality.accrualsFactId,
        quality.cashConversionFactId,
      ].some((i) => i && !seen.has(i)))
  )
    invalid();
  const v = data.valuation;
  const eq = data.equityModel;
  if (
    eq &&
    (v ||
      legacy ||
      data.referenceOnly ||
      !validEquity(eq, data.profile.ticker, data.annual.at(-1), seen) ||
      data.prices.at(-1)?.close !== eq.price ||
      data.prices.at(-1)?.date !== eq.priceDate)
  )
    invalid();
  if (data.earningsMultiple !== undefined && eq?.kind !== "earnings") invalid();
  if (data.bookMultiple !== undefined && eq?.kind !== "book") invalid();
  if (v) {
    for (const k of [
      "fcf",
      "cash",
      "debt",
      "netCash",
      "shares",
      "price",
      "marketCap",
      "enterpriseValue",
      "impliedGrowth",
    ] as const) {
      if (seen.get(v.factIds[k])?.value !== v[k]) invalid();
    }
    if (
      v.taxRate !== 0.25 ||
      v.assumptions.years !== DEFAULT_ASSUMPTIONS.years ||
      v.assumptions.discountRate !== DEFAULT_ASSUMPTIONS.discountRate ||
      v.assumptions.terminalGrowth !== DEFAULT_ASSUMPTIONS.terminalGrowth ||
      v.fy !== data.annual.at(-1)?.fy ||
      v.balanceDate !== seen.get(v.factIds.cash)?.source.end ||
      v.priceDate !== seen.get(v.factIds.price)?.source.end
    )
      invalid();
    if (
      v.cash - v.debt !== v.netCash ||
      v.price * v.shares !== v.marketCap ||
      Math.abs(v.marketCap - v.netCash - v.enterpriseValue) > 0.01 ||
      v.assumptions.discountRate <= v.assumptions.terminalGrowth ||
      impliedGrowth(v.fcf, v.enterpriseValue, v.assumptions) !== v.impliedGrowth
    )
      invalid();
  }
  if (
    data.scenario &&
    ((!v && !eq) ||
      eq?.kind === "book" ||
      eq?.kind === "earnings" ||
      data.scenario.discountRate <= data.scenario.terminalGrowth ||
      data.scenario.years !== (v?.assumptions.years ?? EQUITY_RATES.years))
  )
    invalid();
  const origin = legacy ? "unknown" : (data.origin ?? "unknown");
  const check = checkNote(data.note, data);
  const issues = check.issues;
  const withheld =
    !!data.referenceOnly ||
    legacy ||
    check.status !== "consistent" ||
    !consistentStructure(data.note, data.facts, data.profile.ticker);
  if (withheld) {
    if (!data.referenceOnly)
      data.warnings.unshift(
        "Imported narrative withheld. " +
          (issues[0] ? "Conflict in " + issues[0].sectionId + "." : "Saved claims could not be reconciled.") +
          " Compare the ledger with a fresh report.",
      );
    data.note = { headline: "Imported narrative withheld", summary: "", writer: "template", sections: [] };
    check.status = "review";
    check.issues = issues.map((i) => ({
      ...i,
      excerpt: "",
      message: "Claim withheld. Recheck the cited ledger input " + (i.excerpt.match(/F\d+/)?.[0] ?? "") + ".",
    }));
  }
  if (origin !== "live") {
    for (const f of data.facts) delete f.source.url;
    for (const link of [...data.profile.filings, ...data.filings, ...data.news]) link.url = "";
  }
  return {
    ...data,
    origin,
    schemaVersion: 2,
    imported: true,
    runId: data.runId ?? "legacy",
    withheld,
    check,
    equityModel: withheld ? undefined : eq,
    bookMultiple: withheld ? undefined : data.bookMultiple,
    earningsMultiple: withheld ? undefined : data.earningsMultiple,
    valuation: withheld ? undefined : v,
    scenario: withheld ? undefined : data.scenario,
  } as ResearchReport;
}
