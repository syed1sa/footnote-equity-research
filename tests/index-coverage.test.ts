import { afterEach, describe, expect, it, vi } from "vitest";
import { acmeFacts, fixtureSources } from "@/lib/evals/fixtures";
import { FactStore } from "@/lib/facts";
import { buildFinancials } from "@/lib/finance/statements";
import { importReport } from "@/lib/import";
import { runResearch } from "@/lib/pipeline";
import { toMarkdown } from "@/lib/export";
import { annualSeries, issuerCalendar, interimEnd, quarterlySeries } from "@/lib/sec/xbrl";
import { listsCommon } from "@/lib/sec/inline";
import { parseSubmissions } from "@/lib/sec/edgar";
import { withPredecessor } from "@/lib/sec/supplement";
import * as http from "@/lib/http";
import { checkAccess } from "@/lib/guard";
import * as coordination from "@/lib/coordination";
import { loadNews } from "@/lib/news/news";

const filed = () => acmeFacts();
const period = "2025-12-31";
const latest = (f: ReturnType<typeof filed>) =>
  f.facts["us-gaap"].NetIncomeLoss.units.USD.find((p) => p.end === period && p.start === "2025-01-01")!;
const run = async (
  f = acmeFacts(),
  opts: {
    sic?: string;
    tickers?: string[];
    inline?: string;
    split?: string;
    stale?: boolean;
    exchange?: string;
  } = {},
) =>
  runResearch("ACME", () => {}, {
    peerTickers: [],
    useLlm: false,
    sources: {
      ...fixtureSources,
      loadCompanyFacts: async () => f,
      loadTickers: async () => [
        { ...(await fixtureSources.loadTickers())[0], exchange: opts.exchange ?? "Nasdaq" },
      ],
      loadSubmissions: async (cik) => ({
        ...(await fixtureSources.loadSubmissions(cik)),
        tickers: opts.tickers ?? ["ACME"],
        sic: opts.sic ?? "7372",
      }),
      loadInline: async () => opts.inline ?? "",
      loadPrices: async (t) => {
        const p = await fixtureSources.loadPrices(t);
        return (
          p && { ...p, splitDates: opts.split ? [opts.split] : [], asOf: opts.stale ? "2027-03-01" : p.asOf }
        );
      },
    },
  });
const noShareCount = () => {
  const f = filed();
  delete f.facts.dei;
  return f;
};
const context = (id: string, member = "") =>
  `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier>1</xbrli:identifier>${member ? `<xbrli:segment><xbrldi:explicitMember dimension="us-gaap:StatementClassOfStockAxis">us-gaap:CommonClass${member}Member</xbrldi:explicitMember></xbrli:segment>` : ""}</xbrli:entity><xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate></xbrli:period></xbrli:context>`;
const cover =
  context("main") +
  context("A", "A") +
  context("B", "B") +
  '<ix:nonNumeric name="dei:Security12bTitle" contextRef="main">Class&#160;A Common Stock</ix:nonNumeric><ix:nonNumeric name="dei:TradingSymbol" contextRef="main">ACME</ix:nonNumeric>' +
  '<xbrli:unit id="per"><xbrli:divide><xbrli:unitNumerator><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unitNumerator><xbrli:unitDenominator><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unitDenominator></xbrli:divide></xbrli:unit>';
const amount = (cls: string, value: number, tag = "EarningsPerShareDiluted") =>
  `<ix:nonFraction contextRef="${cls}" name="us-gaap:${tag}" unitRef="per">${value}</ix:nonFraction>`;

describe("Period and issuer boundaries", () => {
  it("keeps adjacent fiscal periods separate even if the issuer repeats its label", () => {
    const f = filed(),
      a = f.facts["us-gaap"].Assets.units.USD;
    a.push({
      ...a[0],
      end: "2024-12-31",
      filed: "2025-02-13",
      val: a.find((p) => p.end === "2024-12-31")!.val,
      form: "10-K",
      fy: 2024,
      accn: "0000000001-25-000003",
    });
    for (const p of a) if (p.form === "10-K" && ["2024-12-31", period].includes(p.end)) p.fy = 2024;
    const warnings: string[] = [];
    expect(issuerCalendar(f, warnings).get(period)).toBe(2025);
    expect(warnings.join()).toContain("Repeated fiscal year");
    expect(annualSeries(f, "totalAssets", "1").get(2024)?.end).toBe("2024-12-31");
  });
  it("uses end dates when two reported quarters have the same label", () => {
    const f = filed(),
      q = f.facts["us-gaap"].NetIncomeLoss.units.USD;
    const march = q.find((p) => p.end === "2026-03-31" && p.start === "2026-01-01")!;
    q.push({ ...march, start: "2026-01-02", end: "2026-04-01" });
    const labels = quarterlySeries(f, "netIncome", "1").map((x) => x.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain("Quarter ended 2026-04-01");
  });
  it("preserves the primary filing through a long stream of current reports", async () => {
    const s = structuredClone(await fixtureSources.loadSubmissions("0000000001"));
    const r = s.filings.recent;
    for (const list of Object.values(r)) if (Array.isArray(list)) list.unshift(...Array(70).fill(list[1]));
    const p = parseSubmissions((await fixtureSources.loadTickers())[0], s);
    expect(p.filings.some((f) => f.form === "10-K")).toBe(true);
    expect(p.filings.some((f) => f.form === "10-Q")).toBe(true);
  });
  it("prevents a subsequent borrowing from moving the interim date and isolates the quote", async () => {
    const f = filed();
    for (const v of Object.values(f.facts["us-gaap"]))
      for (const [k, pts] of Object.entries(v.units)) v.units[k] = pts.filter((p) => p.form === "10-Q");
    f.facts["us-gaap"].LongTermDebt = {
      units: {
        USD: [{ end: "2026-10-01", form: "10-Q", filed: "2026-10-29", accn: "0000000001-26-000001", val: 9 }],
      },
    };
    expect(interimEnd(f)).toBe("2026-09-30");
    const r = await run(f);
    expect(r.referenceOnly).toBe(true);
    expect(r.prices).toHaveLength(1);
    expect(importReport(r).equityModel).toBeUndefined();
    expect(() => importReport({ ...r, prices: [{ ...r.prices[0], close: 0.05 }] })).toThrow();
  });
  it("does not carry predecessor share counts across the Sysco merger", async () => {
    const successor = { ...filed(), cik: 2134688, entityName: "Sysco Holdings Corp", facts: {} };
    const old = { ...filed(), cik: 96021, entityName: "Sysco Corp" };
    const mixed = await withPredecessor("SYY", successor, async () => old);
    expect(mixed.facts.dei).toBeUndefined();
    expect(annualSeries(mixed, "revenue", "2134688").get(2025)?.url).toContain("/96021/");
    expect(await withPredecessor("SYY", successor, async () => ({ ...old, cik: 2 }))).toBe(successor);
  });
});
describe("Statement reconciliations", () => {
  it("requires the same period and filing for profit attributable to outside interests", () => {
    const f = filed(),
      p = latest(f),
      k = f.facts["us-gaap"];
    delete k.NetIncomeLoss;
    k.ProfitLoss = { units: { USD: [{ ...p, val: 1000 }] } };
    const outside = { ...p, val: 45 };
    k.NetIncomeLossAttributableToNoncontrollingInterest = { units: { USD: [outside] } };
    const store = new FactStore(),
      cur = buildFinancials(f, "ACME", "1", store).annual.at(-1)!;
    expect(cur.netIncome).toBe(955);
    expect(store.get(cur.factIds.netIncome!)?.source.inputs).toHaveLength(2);
    outside.accn = "0000000001-26-000067";
    const alt = buildFinancials(f, "ACME", "1", new FactStore()).annual.at(-1)!;
    expect(alt.netIncome).toBeUndefined();
    expect(alt.consolidatedProfit).toBe(1000);
  });
  it("prefers the aggregate operating cash flow over continuing activities", () => {
    const f = filed(),
      k = f.facts["us-gaap"],
      v = annualSeries(f, "operatingCashFlow", "1").get(2025)!;
    k.NetCashProvidedByUsedInOperatingActivitiesContinuingOperations = {
      units: { USD: [{ ...latest(f), val: v.value - 20 }] },
    };
    expect(annualSeries(f, "operatingCashFlow", "1").get(2025)?.value).toBe(v.value);
  });
  it("only reconciles excise taxes when the three amounts tie", () => {
    const f = filed(),
      k = f.facts["us-gaap"],
      p = k.RevenueFromContractWithCustomerExcludingAssessedTax.units.USD.find(
        (x) => x.end === period && x.start === "2025-01-01",
      )!;
    k.RevenueFromContractWithCustomerIncludingAssessedTax = { units: { USD: [{ ...p, val: p.val + 20 }] } };
    k.ExciseAndSalesTaxes = { units: { USD: [{ ...p, val: 20 }] } };
    expect(annualSeries(f, "revenue", "1").get(2025)?.value).toBe(p.val);
    k.ExciseAndSalesTaxes.units.USD[0].val = 19;
    expect(annualSeries(f, "revenue", "1").has(2025)).toBe(false);
  });
  it("keeps the mismatched L3Harris quarter out even without its annual exhibit", () => {
    const f = filed(),
      k = f.facts["us-gaap"];
    f.cik = 202058;
    k.RevenueFromContractWithCustomerExcludingAssessedTax.units.USD.push({
      ...latest(f),
      start: "2025-10-04",
      end: "2026-01-02",
      val: 21865000000,
      accn: "0000202058-26-000015",
    });
    expect(quarterlySeries(f, "revenue", "202058").some((q) => q.value === 21865000000)).toBe(false);
  });
});
describe("Listed common stock", () => {
  it("uses annual EPS without inventing a market capitalisation", async () => {
    const r = await run(noShareCount(), { exchange: "CBOE" });
    expect(r.equityModel?.kind).toBe("earnings");
    expect(r.facts.some((f) => f.key === "ACME.marketCap")).toBe(false);
    const reopened = importReport({ ...r, earningsMultiple: 12 });
    expect(reopened.earningsMultiple).toBe(12);
    expect(toMarkdown(reopened)).toContain("Price to earnings");
    expect(() => importReport({ ...r, bookMultiple: 1 })).toThrow();
    expect(() => importReport({ ...r, equityModel: { ...r.equityModel, base: 70 } })).toThrow();
  });
  it("uses only the matched class and rejects conflicting class values", async () => {
    const f = noShareCount();
    delete f.facts["us-gaap"].EarningsPerShareDiluted;
    const inline = cover + amount("A", 2.25) + amount("B", 337.5);
    const opts = { tickers: ["ACME", "ACME-B"], inline };
    const r = await run(f, opts);
    expect(r.equityModel?.base).toBe(2.25);
    expect(importReport(r).equityModel?.kind).toBe("earnings");
    expect((await run(f, { ...opts, inline: inline + amount("A", 3) })).equityModel).toBeUndefined();
    expect(listsCommon(cover, "2", "ACME")).toBe(false);
    expect(listsCommon(cover.replace("Common Stock", "Preferred Stock"), "1", "ACME")).toBe(false);
    expect(listsCommon(cover.replace('contextRef="main">ACME', 'contextRef="B">ACME'), "1", "ACME")).toBe(
      false,
    );
  });
  it("validates the per-share payout against its source on import", async () => {
    const f = noShareCount();
    delete f.facts["us-gaap"].EarningsPerShareDiluted;
    const r = await run(f, { inline: cover + amount("A", 1.8, "CommonStockDividendsPerShareCashPaid") });
    expect(importReport(r).equityModel?.kind).toBe("dividend");
    const fact = r.facts.find((f) => f.key === "ACME.dividend.FY2025")!;
    fact.source.start = "2025-10-01";
    expect(() => importReport(r)).toThrow();
  });
  it("checks both operands of reconstructed diluted EPS", async () => {
    const f = noShareCount(),
      k = f.facts["us-gaap"];
    delete k.EarningsPerShareDiluted;
    k.NetIncomeLossAvailableToCommonStockholdersDiluted = {
      units: { USD: [{ ...latest(f), val: 233000000 }] },
    };
    const r = await run(f);
    expect(importReport(r).equityModel?.base).toBeCloseTo(2.33);
    r.facts.find((f) => f.key === "ACME.dilutedIncome.FY2025")!.value = 777;
    expect(() => importReport(r)).toThrow();
  });
  it("adds matching bank revenue components without applying industrial quality tests", async () => {
    const f = filed(),
      k = f.facts["us-gaap"],
      p = latest(f);
    k.InterestIncomeExpenseNet = { units: { USD: [{ ...p, val: 800e6 }] } };
    k.NoninterestIncome = { units: { USD: [{ ...p, val: 260e6 }] } };
    k.CommonStockDividendsPerShareDeclared = { units: { "USD/shares": [{ ...p, val: 1.15 }] } };
    const r = await run(f, { sic: "6021" });
    expect(r.annual.at(-1)?.revenue).toBe(1060e6);
    expect(r.equityModel?.kind).toBe("dividend");
    expect(r.quality).toBeUndefined();
  });
  it.each([{ split: "2026-07-01" }, { stale: true }, { tickers: ["ACME", "ACME-B"] }, { exchange: "OTC" }])(
    "refuses unmatched or incomparable per-share inputs %o",
    async (opts) => {
      const r = await run(noShareCount(), opts);
      expect(r.valuation ?? r.equityModel).toBeUndefined();
    },
  );
});
describe("Headline outages", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it.each([429, 403, 503])("respects upstream response %i", async (status) => {
    vi.stubEnv("FINNHUB_API_KEY", "");
    const fetch = vi.spyOn(http, "fetchCached").mockRejectedValue(new http.HttpError(status, "example.test"));
    await loadNews("ACME", "Acme Inc.");
    expect(fetch.mock.calls.filter(([url]) => url.startsWith("https://news.google.com/"))).toHaveLength(
      status === 503 ? 2 : 1,
    );
    expect(
      fetch.mock.calls.filter(([url]) => url.startsWith("https://feeds.finance.yahoo.com/")),
    ).toHaveLength(1);
  });
  it("filters stale and unrelated stories from the secondary feed", async () => {
    vi.stubEnv("FINNHUB_API_KEY", "");
    const item = (title: string, ms: number) =>
      `<item><title>${title}</title><pubDate>${new Date(ms).toUTCString()}</pubDate><link>https://example.com/article</link></item>`;
    vi.spyOn(http, "fetchCached")
      .mockRejectedValueOnce(new http.HttpError(403, "news.google.com"))
      .mockResolvedValueOnce(
        item("Unrelated syndicated story", Date.now()) +
          item("Acme announces earnings", Date.now()) +
          item("Stale ACME filing", 0),
      );
    const news = await loadNews("ACME", "Acme Inc.");
    expect(news?.provider).toBe("Yahoo Finance");
    expect(news?.items.map((i) => i.title)).toEqual(["Acme announces earnings"]);
  });
  it("charges research only after authentication and ticker validation", async () => {
    vi.stubEnv("FOOTNOTE_LIVE", "true");
    vi.stubEnv("ACCESS_CODE", "test-only");
    vi.stubEnv("SEC_USER_AGENT", "dev@local.example");
    vi.spyOn(coordination, "shared").mockReturnValue(true);
    vi.spyOn(coordination, "sharedReady").mockReturnValue(true);
    vi.spyOn(coordination, "recall").mockResolvedValue("research");
    const spend = vi
      .spyOn(coordination, "reserve")
      .mockImplementation(async (bucket) => bucket.startsWith("rejected:"));
    const req = new Request("https://example.test/api/research");
    expect((await checkAccess(req))?.status).toBe(401);
    const ok = new Request(req.url, { headers: { cookie: "footnote_session=" + "a".repeat(64) } });
    expect((await checkAccess(ok, "report", Response.json({}, { status: 400 })))?.status).toBe(400);
    expect(spend.mock.calls.every(([key]) => key.startsWith("rejected:"))).toBe(true);
    expect((await checkAccess(ok))?.status).toBe(429);
    expect(spend.mock.calls.filter(([key]) => key.startsWith("report:"))).toHaveLength(1);
  });
});
