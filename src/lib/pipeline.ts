import {
  attachSecurity,
  issuerDollars,
  nativePeer,
  predecessorFiling,
  supplement,
  withPredecessor,
  attachClassAmounts,
} from "./sec/supplement";
import { resolveDebt } from "./sec/presented-debt";
import { annualExhibit } from "./sec/annual-exhibit";
import { loadInline } from "./sec/inline";
import { checkNote } from "./checker";
import { FactStore } from "./facts";
import { buildEquityModel } from "./finance/equity";
import { computeMarketFacts } from "./finance/market";
import { clean } from "./market/prices";
import { consistentStructure } from "./writer/claims";
import { runSignal, runs } from "./runtime";
import { buildFinancials, type Financials } from "./finance/statements";
import { llmAvailable } from "./llm";
import { triageNews, suggestPeers } from "./agents/news-triage";
import { curatedPeers } from "./peers";
import * as edgar from "./sec/edgar";
import { referenceOnly } from "./finance/raw-statements";
import { hasUsdFinancials, daysBetween, interimEnd } from "./sec/xbrl";
import * as prices from "./market/prices";
import * as news from "./news/news";
import type {
  AgentId,
  CompanyProfile,
  NewsItem,
  PeerRow,
  PipelineEvent,
  ResearchReport,
  Fact,
  ResearchNote,
} from "./types";
import type { MarketFacts, WriterContext } from "./writer/context";
import { templateNote } from "./writer/template";
import { computeValuation, type ValuationInputs } from "./finance/valuation";
import { computeQuality, type QualityResult } from "./finance/quality";
import { llmNote } from "./writer/llm-writer";

/** Everything the pipeline reads from the outside world. Swapped for fixtures in tests. */
export interface DataSources {
  loadInline?: typeof loadInline;
  loadTickers: typeof edgar.loadTickers;
  loadSubmissions: typeof edgar.loadSubmissions;
  loadCompanyFacts: typeof edgar.loadCompanyFacts;
  loadPrices: typeof prices.loadPrices;
  loadSession?: typeof prices.loadSession;
  loadNews: typeof news.loadNews;
}

export const liveSources: DataSources = {
  loadInline,
  loadTickers: edgar.loadTickers,
  loadSubmissions: edgar.loadSubmissions,
  loadCompanyFacts: edgar.loadCompanyFacts,
  loadPrices: prices.loadPrices,
  loadSession: prices.loadSession,
  loadNews: news.loadNews,
};

export interface PipelineOptions {
  sources?: DataSources;
  /** Force the template writer even when an AI key is set. */
  useLlm?: boolean;
  requestedAI?: boolean;
  maxPeers?: number;
  /** Use these peer tickers instead of the curated list or the model's suggestions. */
  peerTickers?: string[];
}

type Emit = (e: PipelineEvent) => void;

export class PipelineError extends Error {}

export async function runResearch(
  query: string,
  emit: Emit,
  opts: PipelineOptions = {},
): Promise<ResearchReport> {
  const src = opts.sources ?? liveSources;
  const useLlm = opts.useLlm ?? llmAvailable();
  const started = Date.now(),
    signal = runSignal();
  const origin = opts.sources && opts.sources !== liveSources ? "demo" : "live";
  const store = new FactStore();
  const warnings: string[] = [];
  if (opts.requestedAI && !useLlm)
    warnings.push("AI is unavailable for this run. Showing the verified ledger summary.");

  const step = async <T>(agent: AgentId, fn: () => Promise<T>, doneMsg?: (r: T) => string): Promise<T> => {
    const t0 = Date.now();
    emit({ type: "agent", agent, status: "running" });
    try {
      signal?.throwIfAborted();
      const r = await fn();
      signal?.throwIfAborted();
      emit({
        type: "agent",
        agent,
        status: "done",
        message: doneMsg?.(r),
        ms: Date.now() - t0,
      });
      return r;
    } catch (e) {
      emit({
        type: "agent",
        agent,
        status: "error",
        message: e instanceof PipelineError ? e.message : "Stage unavailable",
        ms: Date.now() - t0,
      });
      throw e;
    }
  };
  const log = (agent: AgentId, message: string) => emit({ type: "log", agent, message });

  // 1. Resolver: ticker or name -> SEC company.
  const { profile, entries } = await step(
    "resolver",
    async () => {
      const entries = await src.loadTickers();
      const entry =
        origin === "live"
          ? entries.find((e) => e.ticker === query.trim().toUpperCase().replace(".", "-"))
          : edgar.matchTicker(entries, query);
      if (!entry) throw new PipelineError(`No SEC-registered company matches "${query}".`);
      log("resolver", `Matched ${entry.ticker} to ${entry.name} (CIK ${entry.cik}).`);
      const subs = await src.loadSubmissions(entry.cik);
      if (Number(subs.cik) !== Number(entry.cik))
        throw new PipelineError("Issuer identity did not match the submission file.");
      return { profile: edgar.parseSubmissions(entry, subs), entries };
    },
    (r) =>
      `${r.profile.name} · CIK ${r.profile.cik}${r.profile.sicDescription ? ` · ${r.profile.sicDescription}` : ""}`,
  );

  const filings = pickFilings(profile);

  // 2. Filings, market and news agents run in parallel.
  const [fin, priceData, rawNews, intraday] = await Promise.all([
    step(
      "filings",
      async () => {
        const [input, doc] = await Promise.all([
          src.loadCompanyFacts(profile.cik),
          supplement(profile, src.loadInline).catch(() => undefined),
        ]);
        if (+input.cik !== +profile.cik)
          throw new PipelineError("Issuer identity did not match the statement file.");
        const facts =
          issuerDollars(doc, input) ??
          (await withPredecessor(
            profile.ticker,
            await annualExhibit(profile, input, src.loadInline).catch(() => input),
            src.loadCompanyFacts,
          ));
        const predecessor = predecessorFiling(facts);
        if (predecessor) {
          filings.push({ ...predecessor, id: "S" + (filings.length + 1) });
          warnings.push(
            profile.ticker === "SYY"
              ? "Sysco Holdings became the successor issuer in December 2026. The historical figures belong to Sysco Corporation before the merger. No successor valuation is inferred."
              : "XOM became a successor filer in July 2026. Prior periods link to Exxon Mobil Corporation’s filings under CIK 34088.",
          );
        }
        if (Number(facts.cik) !== Number(profile.cik))
          throw new PipelineError("Issuer identity did not match the statement file.");
        const usd = hasUsdFinancials(facts);
        const successorPeriod =
          +profile.cik === 2041610 &&
          profile.filings.find((f) => f.form === "10-K")?.reportDate === "2025-12-31";
        const quarterEnd = usd
          ? successorPeriod
            ? profile.filings.find((f) => f.form === "10-Q")?.reportDate
            : interimEnd(facts)
          : undefined;
        if (quarterEnd || !usd) {
          const raw = referenceOnly(facts, profile.ticker, profile.cik, store, quarterEnd);
          if (successorPeriod)
            raw.warnings = [
              "Skydance’s 2025 annual filing covers a partial successor period. Showing the latest quarter ended " +
                quarterEnd +
                " without combining it with the predecessor.",
            ];
          if (!store.all().length) throw new PipelineError("This issuer has no supported statement tags.");
          return raw;
        }
        const fin = buildFinancials(facts, profile.ticker, profile.cik, store, {
          document: doc,
          sic: profile.sic,
        });
        const annual = profile.filings.find((f) => ["10-K", "10-KT", "20-F", "40-F"].includes(f.form));
        if (annual?.reportDate && fin.annual.at(-1) && annual.reportDate > fin.annual.at(-1)!.periodEnd) {
          fin.staleAnnual = true;
          fin.warnings.push(
            (annual.form === "10-KT"
              ? "The fiscal transition period ends "
              : "The latest annual filing ends ") +
              annual.reportDate +
              ". The available statements are older. Valuation is withheld.",
          );
        }
        if (+profile.cik === 21076 && fin.annual.at(-1)?.periodEnd === "2026-06-30")
          fin.warnings.push(
            "Clorox’s FY2026 statements come from the separately filed financial exhibit in the same 10-K.",
          );
        if (+profile.cik === 2134688 && predecessor) fin.staleAnnual = true;
        attachSecurity(profile, facts, fin, store, doc);
        await attachClassAmounts(profile, fin, store, src.loadInline).catch(() =>
          fin.warnings.push("Additional class-specific filing amounts could not be verified."),
        );
        resolveDebt(facts, fin, store, profile.ticker, doc);
        if (!fin.annual.length)
          throw new PipelineError("No annual financial statements were found in the XBRL data.");
        log(
          "filings",
          `Read ${fin.annual.length} fiscal years from XBRL, FY${fin.annual[0].fy} to FY${fin.annual[fin.annual.length - 1].fy}.`,
        );
        for (const f of filings.slice(0, 3)) log("filings", `${f.form} filed ${f.filed}`);
        return fin;
      },
      (fin) => `${fin.annual.length} years of statements, ${store.all().length} facts`,
    ),
    step(
      "market",
      async () => {
        const p = await src.loadPrices(profile.ticker).catch(() => undefined);
        if (!p) {
          warnings.push("No price data was available. Market multiples and valuation are unavailable.");
          return undefined;
        }
        log("market", `${p.points.length} daily closes from ${p.provider}.`);
        return { ...p, points: clean(p.points) };
      },
      (p) => (p ? `${p.points.length} daily prices from ${p.provider}` : "no price data"),
    ),
    step(
      "news",
      async () => {
        const n = await src.loadNews(profile.ticker, profile.name).catch(() => undefined);
        if (!n) warnings.push("No news source responded.");
        return n;
      },
      (n) => (n ? `${n.items.length} headlines from ${n.provider}` : "no news"),
    ),
    src.loadSession?.(profile.ticker).catch(() => undefined),
  ]);
  // Both Yahoo endpoints carry a time-stamped regular-market price. A
  // daily bar alone never substitutes for an actual session observation.
  const snapshot = priceData?.session;
  const quote = snapshot && (!intraday || snapshot.time > intraday.time) ? snapshot : intraday;
  // A separately sourced common USD quote can still be shown alongside
  // an interim-only filing. Never pass that snapshot to a valuation.
  const last = priceData?.points.at(-1);
  const interimMarket = !!(
    fin.interimEnd &&
    profile.tickers?.includes(profile.ticker) &&
    priceData?.currency === "USD" &&
    priceData.basis === "raw" &&
    last &&
    last.date >= fin.interimEnd &&
    store
      .all()
      .some(
        (f) =>
          f.source.form === "10-Q" && f.source.end === fin.interimEnd && String(f.value).startsWith("USD "),
      )
  );
  if (interimMarket && last && priceData)
    store.add(
      profile.ticker + ".price.last",
      "Last closing price",
      last.close,
      "USD/share",
      {
        kind: "market-data",
        provider: priceData.provider,
        url: priceData.url,
        end: last.date,
        title: "USD close on " + last.date,
      },
      "close on " + last.date,
    );
  if (quote && (!fin.referenceOnly || interimMarket)) {
    const at = quote.time.slice(0, 16).replace("T", " ") + " UTC";
    store.add(
      profile.ticker + ".price.session",
      "Latest regular-session quote",
      quote.price,
      "USD/share",
      {
        kind: "market-data",
        provider: "Yahoo Finance",
        url: quote.url,
        title: "Indicative USD price at " + at,
        end: quote.time.slice(0, 10),
      },
      at,
    );
  }

  // 3. Financials agent: valuation and price statistics, all computed in code.
  let equityModel: ResearchReport["equityModel"];
  let valuation: {
    inputs?: ValuationInputs;
    facts: Record<string, Fact | undefined>;
  } = { facts: {} };
  let quality: {
    result?: QualityResult;
    facts: Record<string, Fact | undefined>;
  } = { facts: {} };
  const market = await step(
    "financials",
    async () => {
      if (fin.referenceOnly) {
        warnings.push(...fin.warnings);
        return {} as MarketFacts;
      }
      const m = computeMarketFacts(store, profile, fin, priceData);
      valuation = computeValuation(store, profile.ticker, fin, m);
      if (!valuation.inputs) equityModel = buildEquityModel(store, profile.ticker, fin, m);
      if (!equityModel && !valuation.inputs && !fin.staleAnnual && m.lastClose)
        fin.warnings.push(
          "Valuation requires comparable per-share earnings or dividends, or verified common shares and a supported cash-flow or book-value basis. None passed all checks.",
        );
      warnings.push(...fin.warnings);
      if (
        /^(60|61|62|63|67)/.test(profile.sic ?? "") ||
        fin.security === "bank" ||
        fin.security === "insurance"
      )
        warnings.push(
          "The industrial quality checklist is omitted for this financial or investment business.",
        );
      else quality = computeQuality(store, profile.ticker, fin.annual);
      const g = valuation.facts.impliedGrowth;
      if (g)
        log(
          "financials",
          `Reverse DCF: the price implies ${((g.value as number) * 100).toFixed(1)}% annual growth in the firm cash flow proxy.`,
        );
      if (quality.result?.scoreFactId)
        log("financials", `Adapted quality checks ${quality.result.passed} of ${quality.result.available}.`);
      return m;
    },
    (m) =>
      `${Object.values(m).filter(Boolean).length} market metrics, ${Object.values(fin.ratios).filter(Boolean).length} ratios, valuation and quality screens`,
  );

  // 4. News agent triage and peers agent.
  let newsItems: NewsItem[] = (rawNews?.items ?? []).map((n, i) => ({
    ...n,
    id: `N${i + 1}`,
  }));
  const [triaged, peers] = await Promise.all([
    (async () => {
      if (fin.referenceOnly || !useLlm || !newsItems.length) return newsItems;
      try {
        log("news", "Classifying headlines for relevance, sentiment and materiality.");
        return await triageNews(profile.name, profile.ticker, newsItems.slice(0, 12));
      } catch {
        warnings.push("Headlines could not be classified.");
        return newsItems;
      }
    })(),
    step(
      "peers",
      async () =>
        fin.referenceOnly
          ? []
          : buildPeers(
              profile,
              entries,
              store,
              src,
              useLlm,
              opts.maxPeers ?? 5,
              (m) => log("peers", m),
              warnings,
              opts.peerTickers,
            ),
      (rows) =>
        rows.length ? `${rows.length} peers: ${rows.map((r) => r.ticker).join(", ")}` : "no peers found",
    ),
  ]);
  newsItems = triaged.slice(0, 12);
  addPeerMedians(store, profile.ticker, peers, fin, market);
  const lastRow = fin.annual[fin.annual.length - 1];
  if (!fin.referenceOnly) {
    if (lastRow?.consolidatedProfit !== undefined || lastRow?.basicIncome !== undefined)
      warnings.push(
        "The latest filing provides a different profit measure. It is shown separately and excluded from parent net margins.",
      );
    if (+profile.cik === 1841666 && lastRow?.periodEnd === "2025-12-31" && lastRow.revenue !== undefined)
      warnings.push("APA’s annual top line includes revenues and other income.");
    if (+profile.cik === 906107 && lastRow?.revenue !== undefined)
      warnings.push("Vivmark’s top line is rental income from operating leases.");
    const missing = Object.entries({
      revenue: lastRow?.revenue,
      "net income": lastRow?.netIncome,
      "operating cash flow": lastRow?.operatingCashFlow,
      "capital expenditure": lastRow?.capex,
      "noncurrent term debt": lastRow?.longTermDebt,
      cash: lastRow?.cash,
    })
      .filter(([, v]) => v === undefined)
      .map(([label]) => label);
    if (missing.length)
      warnings.push(
        (fin.security === "bank" || fin.security === "insurance"
          ? "The financial company uses a different balance sheet. Standard operating-company fields excluded from calculations include "
          : "Latest annual data unavailable for ") +
          missing.join(", ") +
          ".",
      );
  }
  const subject: PeerRow = {
    ticker: profile.ticker,
    name: profile.name,
    isSubject: true,
    cik: profile.cik,
    periodEnd: lastRow?.periodEnd,
    ...comparisonDates(fin, market),
    reason: "Subject",
    fy: lastRow?.fy,
    revenue: lastRow?.revenue,
    revenueGrowth: fin.ratios.revenueGrowth?.value as number | undefined,
    grossMargin: fin.ratios.grossMargin?.value as number | undefined,
    operatingMargin: fin.ratios.operatingMargin?.value as number | undefined,
    netMargin: fin.ratios.netMargin?.value as number | undefined,
    roe: fin.ratios.roe?.value as number | undefined,
    marketCap: market.marketCap?.value as number | undefined,
    pe: market.pe?.value as number | undefined,
    ps: market.ps?.value as number | undefined,
    factIds: Object.fromEntries(
      Object.entries({
        revenue: lastRow?.factIds.revenue,
        revenueGrowth: fin.ratios.revenueGrowth?.id,
        grossMargin: fin.ratios.grossMargin?.id,
        operatingMargin: fin.ratios.operatingMargin?.id,
        netMargin: fin.ratios.netMargin?.id,
        roe: fin.ratios.roe?.id,
        marketCap: market.marketCap?.id,
        pe: market.pe?.id,
        ps: market.ps?.id,
      }).filter(([, v]) => Boolean(v)),
    ) as Record<string, string>,
  };

  // Only ledger-rendered observations can be published, including on model failure.
  const ctx: WriterContext = {
    profile,
    facts: store.all(),
    fin,
    market,
    peers,
    news: newsItems,
    filings,
    valuation: valuation.facts,
    quality: quality.facts,
  };
  const checkCtx = { facts: store.all(), news: newsItems, filings };
  const fallback = templateNote(ctx);
  const valid = (n: ResearchNote) =>
    consistentStructure(n, checkCtx.facts, profile.ticker) && checkNote(n, checkCtx).status === "consistent";
  let note = await step(
    "writer",
    async () => {
      if (!useLlm || !fallback.summary) return fallback;
      for (let attempt = 0; attempt < 2; attempt++) {
        signal?.throwIfAborted();
        try {
          const proposed = await llmNote(ctx, attempt === 1);
          if (valid(proposed)) return proposed;
        } catch {
          log("writer", "Model plan unavailable or invalid. No model claims published.");
        }
      }
      warnings.push(
        "Model selection withheld after two unsuccessful attempts. Showing ledger data only. Retry to request a new ordering.",
      );
      return fallback;
    },
    (n) => (n.writer === "llm" ? "Model ordered, figures rendered from ledger" : "Data summary"),
  );
  const withheld = !valid(note);
  if (withheld) {
    if (!fin.referenceOnly)
      warnings.push(
        "Narrative withheld. The summary or a section did not reconcile with the ledger. Review exceptions and retry.",
      );
    note = {
      headline: "Summary unavailable",
      sections: [],
      summary: "",
      writer: "template",
    };
  }
  const check = await step(
    "checker",
    async () => checkNote(note, checkCtx),
    (r) => `${r.numbersVerified} claims matched · ${r.unassessed} unassessed`,
  );
  if (origin === "demo") {
    for (const f of store.all()) {
      delete f.source.url;
      if (f.source.kind !== "computed") f.source.provider = "Fictional sample";
    }
    for (const f of [...profile.filings, ...filings, ...newsItems]) f.url = "";
  }
  const report: ResearchReport = {
    schemaVersion: 2,
    generatorVersion: "footnote/2.1",
    origin,
    referenceOnly: fin.referenceOnly,
    runId: runs.getStore()?.id ?? crypto.randomUUID(),
    withheld,
    generatedAt: new Date().toISOString(),
    profile,
    facts: store.all(),
    annual: fin.annual,
    quarters: fin.quarterRows,
    prices:
      (!fin.referenceOnly || interimMarket) && priceData?.currency === "USD" && priceData.basis === "raw"
        ? priceData.points.slice(interimMarket ? -1 : -800)
        : [],
    news: newsItems,
    peers: fin.referenceOnly ? [] : [subject, ...peers],
    filings,
    note,
    check,
    warnings: [...new Set(warnings)],
    durationMs: Date.now() - started,
    valuation: valuation.inputs,
    equityModel,
    quality: quality.result,
  };
  signal?.throwIfAborted();
  emit({ type: "result", report });
  return report;
}

const multipleBasis = (fin: Financials) =>
  [fin.ttm.netIncome ? "TTM" : "FY", fin.ttm.revenue ? "TTM" : "FY"].join("/");
function comparisonDates(fin: Financials, market: MarketFacts) {
  const fy = fin.annual.at(-1)?.periodEnd;
  return {
    basis: multipleBasis(fin),
    quoteDate: market.lastClose?.source.end,
    earningsEnd: fin.ttm.netIncome?.source.end ?? fy,
    salesEnd: fin.ttm.revenue?.source.end ?? fy,
  };
}
function near(a: string | undefined, b: string | undefined, limit: number) {
  return !!a && !!b && Math.abs(daysBetween(a, b)) <= limit;
}
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** Peer medians as computed facts, so the writer can say "a premium to peers" with a citation. */
export function addPeerMedians(
  store: FactStore,
  ticker: string,
  peers: PeerRow[],
  fin: Financials,
  market: MarketFacts,
) {
  const metrics: {
    key: keyof PeerRow & string;
    label: string;
    unit: "percent" | "x";
    subject?: Fact;
  }[] = [
    { key: "pe", label: "Peer median P/E", unit: "x", subject: market.pe },
    { key: "ps", label: "Peer median P/S", unit: "x", subject: market.ps },
    {
      key: "operatingMargin",
      label: "Peer median operating margin",
      unit: "percent",
      subject: fin.ratios.operatingMargin,
    },
    {
      key: "grossMargin",
      label: "Peer median gross margin",
      unit: "percent",
      subject: fin.ratios.grossMargin,
    },
    {
      key: "revenueGrowth",
      label: "Peer median revenue growth",
      unit: "percent",
      subject: fin.ratios.revenueGrowth,
    },
  ];
  const target = comparisonDates(fin, market);
  for (const m of metrics) {
    const seen = new Set<string>();
    const rows = peers.filter((p) => {
      const id = p.cik ? String(Number(p.cik)) : p.ticker;
      if (seen.has(id) || p.ticker === ticker || !p.factIds[m.key] || typeof p[m.key] !== "number")
        return false;
      if (m.unit === "x") {
        const end = m.key === "pe" ? "earningsEnd" : "salesEnd";
        if (
          p.basis !== target.basis ||
          !near(p.quoteDate, target.quoteDate, 7) ||
          !near(p[end], target[end], 90)
        )
          return false;
      } else if (p.fy !== fin.annual.at(-1)?.fy || !near(p.periodEnd, fin.annual.at(-1)?.periodEnd, 90))
        return false;
      seen.add(id);
      return true;
    });
    if (rows.length < 2) continue;
    const med = store.addComputed(
      `${ticker}.peerMedian.${m.key}`,
      m.label + " (n=" + rows.length + ")",
      median(rows.map((p) => p[m.key] as number)),
      m.unit,
      `median across ${rows.map((p) => p.ticker).join(", ")}`,
      rows.map((p) => p.factIds[m.key]),
      m.unit === "x" ? multipleBasis(fin) + " (earnings/sales)" : "FY" + fin.annual.at(-1)?.fy,
    );
    if (m.unit === "x" && med && m.subject) {
      store.addComputed(
        `${ticker}.peerPremium.${m.key}`,
        `${m.key === "pe" ? "P/E" : "P/S"} premium or discount to the peer median`,
        (m.subject.value as number) / (med.value as number) - 1,
        "percent",
        "subject multiple / peer median - 1",
        [m.subject, med],
        "latest",
      );
    }
  }
}

function pickFilings(profile: CompanyProfile) {
  const want = ["10-K", "10-KT", "20-F", "40-F", "10-Q", "8-K", "8-K12B"];
  const picked = [];
  for (const form of want) {
    const n = form === "8-K" ? 3 : 1;
    picked.push(...profile.filings.filter((f) => f.form === form).slice(0, n));
  }
  return picked.sort((a, b) => b.filed.localeCompare(a.filed)).map((f, i) => ({ ...f, id: `S${i + 1}` }));
}

async function buildPeers(
  profile: CompanyProfile,
  entries: edgar.TickerEntry[],
  store: FactStore,
  src: DataSources,
  useLlm: boolean,
  max: number,
  log: (m: string) => void,
  warnings: string[],
  override?: string[],
): Promise<PeerRow[]> {
  let candidates = override ?? curatedPeers(profile.ticker, max + 2);
  if (override) log(`Using the requested peers: ${override.join(", ")}.`);
  else if (candidates) log(`Using the curated peer group: ${candidates.join(", ")}.`);
  else if (useLlm) {
    try {
      candidates = await suggestPeers(profile.name, profile.ticker, profile.sicDescription);
      log(`Model suggested ${candidates.join(", ")}; checking each against SEC records.`);
    } catch {
      warnings.push("Peer suggestions unavailable.");
    }
  }
  if (!candidates?.length) return [];

  const verified: edgar.TickerEntry[] = [];
  const seen = new Set([Number(profile.cik)]);
  for (const t of candidates) {
    const entry = entries.find((e) => e.ticker === t.toUpperCase().replace(".", "-"));
    if (!entry) {
      warnings.push("Unmatched peer " + t);
      continue;
    }
    if (seen.has(Number(entry.cik))) {
      log("Excluded duplicate issuer " + t);
      continue;
    }
    seen.add(Number(entry.cik));
    if (verified.length >= max) {
      log("Peer limit reached. Skipped " + t);
      continue;
    }
    verified.push(entry);
  }
  const rows = await Promise.all(
    verified.map(async (e): Promise<PeerRow | undefined> => {
      try {
        const [input, subs, px] = await Promise.all([
          src.loadCompanyFacts(e.cik),
          src.loadSubmissions(e.cik),
          src.loadPrices(e.ticker).catch(() => undefined),
        ]);
        if (+subs.cik !== +e.cik || +input.cik !== +e.cik) throw Error("Wrong peer identity");
        const peerProfile = edgar.parseSubmissions(e, subs);
        const doc = await supplement(peerProfile, src.loadInline).catch(() => undefined);
        const native = doc && nativePeer(peerProfile, doc, store);
        if (native) return native;
        const facts =
          issuerDollars(doc, input) ?? (await withPredecessor(e.ticker, input, src.loadCompanyFacts));
        if (!hasUsdFinancials(facts)) throw Error("Unsupported peer data");
        const fin = buildFinancials(facts, e.ticker, e.cik, store, {
          document: doc,
          sic: peerProfile.sic,
          years: 3,
          keyPrefix: "peer:",
          quarterly: true,
        });
        const cur = fin.annual[fin.annual.length - 1];
        if (!cur) throw Error("Missing peer statements");
        attachSecurity(peerProfile, facts, fin, store, doc, "peer:");
        const mkt = computeMarketFacts(store, peerProfile, fin, px, "peer:");
        const r = fin.ratios;
        const ids: Record<string, string> = {};
        const put = (k: string, f?: Fact) => {
          if (f) ids[k] = f.id;
          return f?.value as number | undefined;
        };
        return {
          ticker: e.ticker,
          name: e.name,
          cik: e.cik,
          periodEnd: cur.periodEnd,
          ...comparisonDates(fin, mkt),
          reason:
            (override
              ? "Requested"
              : curatedPeers(profile.ticker, 1)
                ? "Curated industry group"
                : "Model suggestion") +
            " · " +
            (peerProfile.sicDescription ?? "industry unconfirmed"),
          fy: cur.fy,
          revenue: put("revenue", cur.factIds.revenue ? store.get(cur.factIds.revenue) : undefined),
          revenueGrowth: put("revenueGrowth", r.revenueGrowth),
          grossMargin: put("grossMargin", r.grossMargin),
          operatingMargin: put("operatingMargin", r.operatingMargin),
          netMargin: put("netMargin", r.netMargin),
          roe: put("roe", r.roe),
          marketCap: put("marketCap", mkt.marketCap),
          pe: put("pe", mkt.pe),
          ps: put("ps", mkt.ps),
          factIds: ids,
        };
      } catch {
        warnings.push("Could not compare " + e.ticker + ". Check financial coverage.");
        return undefined;
      }
    }),
  );
  return rows.filter((r): r is PeerRow => Boolean(r));
}
