import { checkNote } from "./checker";
import { FactStore } from "./facts";
import { annualisedVolatility, highLow, lastNDays, maxDrawdown, periodReturn, safeDiv, isNum } from "./finance/math";
import { buildFinancials, type Financials } from "./finance/statements";
import { llmAvailable } from "./llm";
import { triageNews, suggestPeers } from "./agents/news-triage";
import { curatedPeers } from "./peers";
import * as edgar from "./sec/edgar";
import { hasUsdFinancials, reportingCurrencies } from "./sec/xbrl";
import * as prices from "./market/prices";
import * as news from "./news/news";
import type { AgentId, CompanyProfile, NewsItem, PeerRow, PipelineEvent, PricePoint, ResearchReport, Fact, CheckReport, ResearchNote } from "./types";
import type { MarketFacts, WriterContext } from "./writer/context";
import { templateNote } from "./writer/template";
import { computeValuation, type ValuationInputs } from "./finance/valuation";
import { computeQuality, type QualityResult } from "./finance/quality";
import { llmNote } from "./writer/llm-writer";

/** Everything the pipeline reads from the outside world. Swapped for fixtures in tests. */
export interface DataSources {
  loadTickers: typeof edgar.loadTickers;
  loadSubmissions: typeof edgar.loadSubmissions;
  loadCompanyFacts: typeof edgar.loadCompanyFacts;
  loadPrices: typeof prices.loadPrices;
  loadNews: typeof news.loadNews;
}

export const liveSources: DataSources = {
  loadTickers: edgar.loadTickers,
  loadSubmissions: edgar.loadSubmissions,
  loadCompanyFacts: edgar.loadCompanyFacts,
  loadPrices: prices.loadPrices,
  loadNews: news.loadNews,
};

export interface PipelineOptions {
  sources?: DataSources;
  /** Force the template writer even when an AI key is set. */
  useLlm?: boolean;
  maxPeers?: number;
  /** Use these peer tickers instead of the curated list or the model's suggestions. */
  peerTickers?: string[];
  /** Extra pause after each agent, used only by the demo so the steps are visible. */
  paceMs?: number;
}

type Emit = (e: PipelineEvent) => void;

export class PipelineError extends Error {}

export async function runResearch(query: string, emit: Emit, opts: PipelineOptions = {}): Promise<ResearchReport> {
  const src = opts.sources ?? liveSources;
  const useLlm = opts.useLlm ?? llmAvailable();
  const started = Date.now();
  const store = new FactStore();
  const warnings: string[] = [];

  const step = async <T>(agent: AgentId, fn: () => Promise<T>, doneMsg?: (r: T) => string): Promise<T> => {
    const t0 = Date.now();
    emit({ type: "agent", agent, status: "running" });
    try {
      const r = await fn();
      if (opts.paceMs) await new Promise((res) => setTimeout(res, opts.paceMs));
      emit({ type: "agent", agent, status: "done", message: doneMsg?.(r), ms: Date.now() - t0 });
      return r;
    } catch (e) {
      emit({ type: "agent", agent, status: "error", message: (e as Error).message, ms: Date.now() - t0 });
      throw e;
    }
  };
  const log = (agent: AgentId, message: string) => emit({ type: "log", agent, message });

  // 1. Resolver: ticker or name -> SEC company.
  const { profile, entries } = await step(
    "resolver",
    async () => {
      const entries = await src.loadTickers();
      const entry = edgar.matchTicker(entries, query);
      if (!entry) throw new PipelineError(`No SEC-registered company matches "${query}".`);
      log("resolver", `Matched ${entry.ticker} to ${entry.name} (CIK ${entry.cik}).`);
      const subs = await src.loadSubmissions(entry.cik);
      return { profile: edgar.parseSubmissions(entry, subs), entries };
    },
    (r) => `${r.profile.name} · CIK ${r.profile.cik}${r.profile.sicDescription ? ` · ${r.profile.sicDescription}` : ""}`,
  );

  const filings = pickFilings(profile);

  // 2. Filings, market and news agents run in parallel.
  const [fin, priceData, rawNews] = await Promise.all([
    step(
      "filings",
      async () => {
        const facts = await src.loadCompanyFacts(profile.cik);
        if (!hasUsdFinancials(facts)) {
          throw new PipelineError(
            `${profile.name} reports in ${reportingCurrencies(facts).join(", ") || "an unsupported format"}; this version supports USD reporters only.`,
          );
        }
        const fin = buildFinancials(facts, profile.ticker, profile.cik, store);
        if (!fin.annual.length) throw new PipelineError("No annual financial statements were found in the XBRL data.");
        log("filings", `Read ${fin.annual.length} fiscal years from XBRL, FY${fin.annual[0].fy} to FY${fin.annual[fin.annual.length - 1].fy}.`);
        for (const f of filings.slice(0, 3)) log("filings", `${f.form} filed ${f.filed}`);
        return fin;
      },
      (fin) => `${fin.annual.length} years of statements, ${store.all().length} facts`,
    ),
    step(
      "market",
      async () => {
        const p = await src.loadPrices(profile.ticker);
        if (!p) {
          warnings.push("No price data was available, so valuation multiples and the DCF panel are missing. Add a free TIINGO_API_KEY (see the README) for dependable prices.");
          return undefined;
        }
        log("market", `${p.points.length} daily closes from ${p.provider}.`);
        return p;
      },
      (p) => (p ? `${p.points.length} daily prices from ${p.provider}` : "no price data"),
    ),
    step(
      "news",
      async () => {
        const n = await src.loadNews(profile.ticker, profile.name);
        if (!n) warnings.push("No news source responded.");
        return n;
      },
      (n) => (n ? `${n.items.length} headlines from ${n.provider}` : "no news"),
    ),
  ]);

  // 3. Financials agent: valuation and price statistics, all computed in code.
  let valuation: { inputs?: ValuationInputs; facts: Record<string, Fact | undefined> } = { facts: {} };
  let quality: { result?: QualityResult; facts: Record<string, Fact | undefined> } = { facts: {} };
  const market = await step(
    "financials",
    async () => {
      const m = computeMarketFacts(store, profile, fin, priceData);
      valuation = computeValuation(store, profile.ticker, fin, m);
      quality = computeQuality(store, profile.ticker, fin.annual);
      const g = valuation.facts.impliedGrowth;
      if (g) log("financials", `Reverse DCF: the price implies ${((g.value as number) * 100).toFixed(1)}% a year free cash flow growth.`);
      if (quality.result?.scoreFactId) log("financials", `Piotroski F-score ${quality.result.passed} of ${quality.result.available}.`);
      return m;
    },
    (m) => `${Object.values(m).filter(Boolean).length} market metrics, ${Object.values(fin.ratios).filter(Boolean).length} ratios, valuation and quality screens`,
  );

  // 4. News agent triage and peers agent.
  let newsItems: NewsItem[] = (rawNews?.items ?? []).map((n, i) => ({ ...n, id: `N${i + 1}` }));
  const [triaged, peers] = await Promise.all([
    (async () => {
      if (!useLlm || !newsItems.length) return newsItems;
      try {
        log("news", "Classifying headlines for relevance, sentiment and materiality.");
        return await triageNews(profile.name, profile.ticker, newsItems);
      } catch (e) {
        warnings.push(`News triage failed: ${(e as Error).message}`);
        return newsItems;
      }
    })(),
    step(
      "peers",
      async () => buildPeers(profile, entries, store, src, useLlm, opts.maxPeers ?? 5, (m) => log("peers", m), warnings, opts.peerTickers),
      (rows) => (rows.length ? `${rows.length} peers: ${rows.map((r) => r.ticker).join(", ")}` : "no peers found"),
    ),
  ]);
  newsItems = triaged.slice(0, 12);
  addPeerMedians(store, profile.ticker, peers, fin, market);
  const lastRow = fin.annual[fin.annual.length - 1];
  const subject: PeerRow = {
    ticker: profile.ticker,
    name: profile.name,
    isSubject: true,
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

  // 5. Writer agent, then 6. fact-checker, with one revision round if needed.
  const ctx: WriterContext = { profile, facts: store.all(), fin, market, peers, news: newsItems, filings, valuation: valuation.facts, quality: quality.facts };
  const checkCtx = { facts: store.all(), news: newsItems, filings };
  let note: ResearchNote;
  let check: CheckReport;

  note = await step(
    "writer",
    async () => {
      if (!useLlm) {
        log("writer", "No ANTHROPIC_API_KEY set: using the template writer.");
        return templateNote(ctx);
      }
      try {
        log("writer", "Drafting the note from the fact table.");
        return (await llmNote(ctx)).note;
      } catch (e) {
        warnings.push(`AI writer failed (${(e as Error).message}); used the template writer instead.`);
        return templateNote(ctx);
      }
    },
    (n) => `${n.sections.length} sections (${n.writer === "llm" ? n.model : "template writer"})`,
  );

  check = await step(
    "checker",
    async () => {
      let report = checkNote(note, checkCtx);
      log("checker", `Draft 1: ${report.numbersVerified}/${report.numbersFound} figures verified, ${report.citationsValid}/${report.citationsFound} citations valid.`);
      const errors = report.issues.filter((i) => i.severity === "error");
      if (errors.length && note.writer === "llm") {
        log("checker", `Sending ${report.issues.length} issue(s) back to the writer for a revision.`);
        try {
          const revised = (await llmNote(ctx, { previous: note, issues: report.issues })).note;
          const report2 = checkNote(revised, checkCtx);
          log("checker", `Draft 2: ${report2.numbersVerified}/${report2.numbersFound} figures verified, ${report2.citationsValid}/${report2.citationsFound} citations valid.`);
          if (report2.score >= report.score) {
            note = revised;
            report = report2;
          }
        } catch (e) {
          warnings.push(`Revision failed: ${(e as Error).message}`);
        }
      }
      return report;
    },
    (r) => `Verification score ${r.score}/100 · ${r.issues.length} issue(s)`,
  );

  const report: ResearchReport = {
    generatedAt: new Date().toISOString(),
    profile,
    facts: store.all(),
    annual: fin.annual,
    quarters: fin.quarterRows,
    prices: priceData ? lastNDays(priceData.points, 730) : [],
    news: newsItems,
    peers: [subject, ...peers],
    filings,
    note,
    check,
    warnings,
    durationMs: Date.now() - started,
    valuation: valuation.inputs,
    quality: quality.result,
  };
  emit({ type: "result", report });
  return report;
}

const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** Peer medians as computed facts, so the writer can say "a premium to peers" with a citation. */
export function addPeerMedians(store: FactStore, ticker: string, peers: PeerRow[], fin: Financials, market: MarketFacts) {
  const metrics: { key: keyof PeerRow & string; label: string; unit: "percent" | "x"; subject?: Fact }[] = [
    { key: "pe", label: "Peer median P/E", unit: "x", subject: market.pe },
    { key: "ps", label: "Peer median P/S", unit: "x", subject: market.ps },
    { key: "operatingMargin", label: "Peer median operating margin", unit: "percent", subject: fin.ratios.operatingMargin },
    { key: "grossMargin", label: "Peer median gross margin", unit: "percent", subject: fin.ratios.grossMargin },
    { key: "revenueGrowth", label: "Peer median revenue growth", unit: "percent", subject: fin.ratios.revenueGrowth },
  ];
  for (const m of metrics) {
    const rows = peers.filter((p) => typeof p[m.key] === "number" && p.factIds[m.key]);
    if (rows.length < 2) continue;
    const med = store.addComputed(
      `${ticker}.peerMedian.${m.key}`,
      m.label,
      median(rows.map((p) => p[m.key] as number)),
      m.unit,
      `median across ${rows.map((p) => p.ticker).join(", ")}`,
      rows.map((p) => p.factIds[m.key]),
      "latest fiscal year",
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
  const want = ["10-K", "20-F", "40-F", "10-Q", "8-K"];
  const picked = [];
  for (const form of want) {
    const n = form === "8-K" ? 3 : 1;
    picked.push(...profile.filings.filter((f) => f.form === form).slice(0, n));
  }
  return picked.sort((a, b) => b.filed.localeCompare(a.filed)).map((f, i) => ({ ...f, id: `S${i + 1}` }));
}

export function computeMarketFacts(
  store: FactStore,
  profile: CompanyProfile,
  fin: Financials,
  priceData: { provider: string; url: string; points: PricePoint[] } | undefined,
  keyPrefix = "",
): MarketFacts {
  const t = `${keyPrefix}${profile.ticker}`;
  const m: MarketFacts = {};
  if (!priceData?.points.length) return m;
  const pts = priceData.points;
  const last = pts[pts.length - 1];
  const year = lastNDays(pts, 365);
  const src = {
    kind: "market-data" as const,
    provider: priceData.provider,
    title: `Daily closing prices to ${last.date}`,
    url: priceData.url,
  };
  m.lastClose = store.add(`${t}.price.last`, "Last closing price", last.close, "USD/share", src, `close on ${last.date}`);
  const hl = highLow(year);
  if (hl) {
    m.high52 = store.add(`${t}.price.high52`, "52-week high (close)", hl.high, "USD/share", src, `to ${last.date}`);
    m.low52 = store.add(`${t}.price.low52`, "52-week low (close)", hl.low, "USD/share", src, `to ${last.date}`);
  }
  m.return1y = store.addComputed(`${t}.price.return1y`, "One-year price return", periodReturn(year), "percent", "last close / close one year earlier - 1", [m.lastClose], `to ${last.date}`);
  m.volatility = store.addComputed(`${t}.price.vol1y`, "Annualised volatility (1 year)", annualisedVolatility(year), "percent", "stdev of daily log returns x sqrt(252)", [m.lastClose], `to ${last.date}`);
  m.maxDrawdown = store.addComputed(`${t}.price.mdd1y`, "Maximum drawdown (1 year)", maxDrawdown(year), "percent", "largest peak-to-trough fall in closing prices", [m.lastClose], `to ${last.date}`);

  const shares = fin.sharesOutstanding;
  if (shares && typeof shares.value === "number") {
    m.marketCap = store.addComputed(`${t}.marketCap`, "Market capitalisation", last.close * shares.value, "USD", "last close x shares outstanding", [m.lastClose, shares], `on ${last.date}`);
  }
  const cur = fin.annual[fin.annual.length - 1];
  const earnings: Fact | undefined = fin.ttm.netIncome ?? (cur?.factIds.netIncome ? store.get(cur.factIds.netIncome) : undefined);
  const sales: Fact | undefined = fin.ttm.revenue ?? (cur?.factIds.revenue ? store.get(cur.factIds.revenue) : undefined);
  const mc = m.marketCap?.value as number | undefined;
  const e = earnings?.value as number | undefined;
  if (isNum(mc) && isNum(e) && e > 0) {
    m.pe = store.addComputed(`${t}.pe`, `Price to earnings (${earnings!.period?.startsWith("TTM") ? "trailing twelve months" : earnings!.period})`, mc / e, "x", "market cap / net income", [m.marketCap, earnings], `on ${last.date}`);
  }
  m.ps = store.addComputed(`${t}.ps`, `Price to sales (${sales?.period?.startsWith("TTM") ? "trailing twelve months" : sales?.period ?? ""})`, safeDiv(mc, sales?.value as number), "x", "market cap / revenue", [m.marketCap, sales], `on ${last.date}`);
  const fcfId = cur?.factIds.freeCashFlow;
  const fcf = fcfId ? (store.get(fcfId)?.value as number) : undefined;
  m.fcfYield = store.addComputed(`${t}.fcfYield`, `Free cash flow yield (FY${cur?.fy})`, safeDiv(fcf, mc), "percent", "free cash flow / market cap", [fcfId, m.marketCap], `on ${last.date}`);
  return m;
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
    } catch (e) {
      warnings.push(`Peer suggestion failed: ${(e as Error).message}`);
    }
  }
  if (!candidates?.length) return [];

  const verified = candidates
    .map((t) => entries.find((e) => e.ticker === t || e.ticker === t.replace(".", "-")))
    .filter((e): e is edgar.TickerEntry => Boolean(e))
    .slice(0, max);
  const rejected = candidates.filter((t) => !verified.some((v) => v.ticker === t || v.ticker === t.replace(".", "-")));
  if (rejected.length) log(`Not found as SEC filers, skipped: ${rejected.join(", ")}.`);

  const rows = await Promise.all(
    verified.map(async (e): Promise<PeerRow | undefined> => {
      try {
        const [facts, px] = await Promise.all([src.loadCompanyFacts(e.cik), src.loadPrices(e.ticker).catch(() => undefined)]);
        if (!hasUsdFinancials(facts)) return undefined;
        const peerProfile = { ...profile, ticker: e.ticker, cik: e.cik, name: e.name };
        const fin = buildFinancials(facts, e.ticker, e.cik, store, { years: 3, keyPrefix: "peer:", quarterly: true });
        const cur = fin.annual[fin.annual.length - 1];
        if (!cur) return undefined;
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
      } catch (err) {
        log(`Could not load ${e.ticker}: ${(err as Error).message}`);
        return undefined;
      }
    }),
  );
  return rows.filter((r): r is PeerRow => Boolean(r));
}
