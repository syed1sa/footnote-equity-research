import { describe, it, expect, vi, afterEach } from "vitest";
import { runResearch, type DataSources } from "@/lib/pipeline";
import { fixtureSources, DEMO_PEERS, acmeFacts, acmePrices } from "@/lib/evals/fixtures";
import { checkNote } from "@/lib/checker";
import { importReport } from "@/lib/import";
import { toMarkdown, toCsv } from "@/lib/export";
import { FactStore } from "@/lib/facts";
import { annualSeries, hasUsdFinancials, latestSharesOutstanding } from "@/lib/sec/xbrl";
import { matchTicker, type CompanyFactsFile, type XbrlPoint } from "@/lib/sec/edgar";
import { computeValuation, dcfPerShare, scenarioGrid, impliedGrowth } from "@/lib/finance/valuation";
import { buildFinancials } from "@/lib/finance/statements";
import { computeQuality, piotroski } from "@/lib/finance/quality";
import { identityChecks, runLiveChecks } from "@/lib/evals/live";
import { returnOnAverage } from "@/lib/finance/math";
import { clean } from "@/lib/market/prices";
import { readReport } from "@/lib/stream";
import { fetchCached } from "@/lib/http";
import { runs } from "@/lib/runtime";
import { triageNews } from "@/lib/agents/news-triage";
import { reserve } from "@/lib/coordination";
import { applyPlan } from "@/lib/writer/llm-writer";
import { catalogue } from "@/lib/writer/claims";
import { jsonCall } from "@/lib/llm";

vi.mock("@/lib/llm", () => ({
  jsonCall: vi.fn(),
  llmAvailable: () => false,
  FAST_MODEL: "test",
  WRITER_MODEL: "test",
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
const run = (sources: Partial<DataSources> = {}, peerTickers: string[] = [], useLlm = false) =>
  runResearch("ACME", () => {}, { sources: { ...fixtureSources, ...sources }, peerTickers, useLlm });
const changed = (change: (f: CompanyFactsFile) => void) =>
  run({
    loadCompanyFacts: async () => {
      const f = acmeFacts();
      change(f);
      return f;
    },
  });
const demo = await run({}, DEMO_PEERS);
const byKey = (key: string, r = demo) => r.facts.find((f) => f.key === "ACME." + key);
const plain = () => JSON.parse(JSON.stringify(demo));
describe("Claim and file boundaries", () => {
  it("includes real ledger context and no aggregate grade", () => {
    expect(demo.check).not.toHaveProperty("score");
    expect(demo.note).not.toHaveProperty("stance");
    expect(demo.check.status).toBe("consistent");
    expect(demo.check.numbersVerified).toBeGreaterThan(10);
    expect(demo.check.uncitedSentences).toBe(0);
  });
  it("accepts rounded totals and explicitly directed declines", () => {
    const rev = byKey("revenue.FY2025")!,
      g = byKey("ratio.revenueGrowth.FY2025")!;
    expect(
      checkNote({ ...demo.note, sections: [], summary: `Revenue was $1.5B in FY2025 [${rev.id}].` }, demo)
        .issues,
    ).toEqual([]);
    const decline = { ...g, value: -0.25 };
    expect(
      checkNote(
        { ...demo.note, sections: [], summary: `Revenue fell by 25% [${g.id}].` },
        { ...demo, facts: [decline] },
      ).issues,
    ).toEqual([]);
  });
  it("retains provenance, recalculates edited reports and blocks dangerous or partial links", () => {
    const file = plain();
    expect(importReport(file)).toMatchObject({ origin: "demo", imported: true, withheld: false });
    file.note.summary = "Revenue was $99.99B [" + byKey("revenue.FY2025")!.id + "].";
    file.check = { score: 100 };
    const result = importReport(file);
    expect(result.withheld).toBe(true);
    expect(result.check.status).toBe("review");
    expect(toMarkdown(result)).not.toContain("$99.99B");
    expect(JSON.stringify(result)).not.toContain("99.99B");
    file.facts[0].source.url = "javascript:void(0)";
    expect(() => importReport(file)).toThrow();
    expect(() => importReport({ profile: file.profile, note: file.note, facts: [] })).toThrow();
  });
  it("rejects duplicate IDs, broken dependencies, incorrect units, contradictory rows and valuation edits", () => {
    const changes = [
      (r: typeof demo) => (r.facts[0].id = r.facts[1].id),
      (r: typeof demo) => (r.facts[0].source.inputs = ["F99999"]),
      (r: typeof demo) => (r.annual[0].revenue = 3),
      (r: typeof demo) => (r.facts[0].unit = "x"),
      (r: typeof demo) => (r.valuation!.netCash = 5),
    ];
    for (const edit of changes) {
      const r = plain();
      edit(r);
      expect(() => importReport(r)).toThrow();
    }
  });
  it("keeps legacy files unconfirmed with no published narrative", () => {
    const file = plain();
    delete file.schemaVersion;
    delete file.origin;
    expect(importReport(file)).toMatchObject({ origin: "unknown", withheld: true, imported: true });
  });
  it("provides source mapping and provenance in every format", () => {
    const md = toMarkdown(demo);
    expect(md).toContain("Fictional demo");
    expect(toCsv(demo)).toContain("Fictional demo");
    expect(JSON.stringify(demo)).not.toContain("sec.gov");
    for (const [, n] of md.matchAll(/\[\^(\d+)\]/g)) expect(md).toContain("[^" + n + "]:");
  });
  it("detects conflicting ledger keys and refuses partial calculations", () => {
    const s = new FactStore(),
      src = demo.facts[0].source;
    const a = s.add("a", "A", 0, "USD", src);
    expect(() => s.add("a", "A", 1, "USD", src)).toThrow();
    expect(s.addComputed("b", "B", 2, "USD", "a + b", [a, undefined])).toBeUndefined();
  });
  it("rejects a repeated invalid model response and retains only deterministic observations", async () => {
    vi.mocked(jsonCall).mockResolvedValue({
      data: { summary: "$99.99B [F77]" },
      model: "test",
      inputTokens: 20,
      outputTokens: 10,
    });
    const r = await run({ loadNews: async () => undefined }, [], true);
    expect(jsonCall).toHaveBeenCalledTimes(2);
    expect(r.warnings.join(" ")).toContain("withheld");
    expect(r.note.writer).toBe("template");
    expect(JSON.stringify(r)).not.toContain("99.99B");
  });
  it("rejects duplicate model sections and references", () => {
    const store = new FactStore();
    const fin = buildFinancials(acmeFacts(), "ACME", "1", store);
    const ctx = {
      profile: demo.profile,
      fin,
      market: {},
      facts: store.all(),
      peers: [],
      news: [],
      filings: [],
    };
    const sections = catalogue(ctx).map((g) => ({ id: g.id, facts: g.facts.map((f) => f.id) }));
    expect(applyPlan(ctx, { sections }, "model").writer).toBe("llm");
    const bad = structuredClone(sections);
    bad[1] = bad[0];
    expect(() => applyPlan(ctx, { sections: bad }, "model")).toThrow();
    sections[0].facts[1] = sections[0].facts[0];
    expect(() => applyPlan(ctx, { sections }, "model")).toThrow();
  });
  it("missing triage does not imply neutral", async () => {
    vi.mocked(jsonCall).mockResolvedValue({
      data: { items: [] },
      model: "test",
      inputTokens: 10,
      outputTokens: 20,
    });
    const rows = await triageNews("A", "A", demo.news);
    expect(rows.every((n) => !n.sentiment && !n.materiality && !n.why)).toBe(true);
  });
});
describe("Accounting", () => {
  it.each([
    "LongTermDebtNoncurrent",
    "CashAndCashEquivalentsAtCarryingValue",
    "LongTermDebtCurrent",
    "ShortTermBorrowings",
  ])("withholds missing %s", async (key) => {
    const r = await changed((f) => {
      delete f.facts["us-gaap"][key];
    });
    expect(r.valuation).toBeUndefined();
    expect(byKey("valuation.enterpriseValue", r)).toBeUndefined();
    if (key === "LongTermDebtNoncurrent")
      expect(r.quality!.tests.find((t) => t.key === "leverageFalling")!.pass).toBeUndefined();
    expect(r.warnings.join(" ")).toContain("Enterprise value");
  });
  it("reconciles the firm cash flow proxy, zero debt and the EV bridge", async () => {
    const v = demo.valuation!;
    expect(v.fcf).toBe(395e6);
    expect(v.enterpriseValue).toBe(8600e6);
    const r = await changed((f) => {
      for (const k of ["LongTermDebtNoncurrent", "InterestPaidNet"])
        f.facts["us-gaap"][k].units.USD.forEach((p) => (p.val = 0));
    });
    expect(r.valuation!.enterpriseValue).toBe(8200e6);
    expect(r.valuation!.fcf).toBe(380e6);
  });
  it("independent Apple FY2025 statement subset", () => {
    // USD millions, transcribed from the 10-K linked in docs/ARCHITECTURE.md.
    const values = {
      Revenues: 416161,
      OperatingIncomeLoss: 133050,
      NetCashProvidedByUsedInOperatingActivities: 111482,
      PaymentsToAcquirePropertyPlantAndEquipment: 12715,
      CashAndCashEquivalentsAtCarryingValue: 35934,
      LongTermDebtCurrent: 12350,
      CommercialPaper: 7979,
      LongTermDebtNoncurrent: 78328,
    };
    const file: CompanyFactsFile = { cik: 320193, entityName: "Apple", facts: { "us-gaap": {} } };
    Object.entries(values).forEach(
      ([name, val], i) =>
        (file.facts["us-gaap"][name] = {
          units: {
            USD: [
              {
                start: i < 4 ? "2024-09-29" : undefined,
                end: "2025-09-27",
                val: val * 1e6,
                fy: 2025,
                filed: "2025-10-31",
                form: "10-K",
                accn: "0000320193-25-000079",
              },
            ],
          },
        }),
    );
    const s = new FactStore(),
      fin = buildFinancials(file, "AAPL", "320193", s);
    const cap = s.add("cap", "Illustrative", 1e12, "USD", {
      kind: "market-data",
      provider: "fixture",
      title: "test",
    });
    const { facts, inputs } = computeValuation(s, "AAPL", fin, { marketCap: cap });
    expect(fin.annual[0].freeCashFlow).toBe(98767e6);
    expect(fin.ratios.operatingMargin!.value).toBeCloseTo(0.319708, 6);
    expect(facts.enterpriseValue!.value).toBe(1e12 + 62723e6);
    expect(inputs).toBeUndefined();
  });
  it("maps Target and January calendars using each filing's own label", () => {
    const point = (start: string, end: string, fy: number, filed: string): XbrlPoint => ({
      start,
      end,
      fy,
      filed,
      form: "10-K",
      accn: filed,
      val: 1,
    });
    const points = [
      point("2023-01-29", "2024-02-03", 2023, "2024-03-13"),
      point("2024-02-04", "2025-02-01", 2024, "2025-03-12"),
      point("2023-01-29", "2024-02-03", 2024, "2025-03-12"),
    ];
    const f = {
      cik: 27419,
      entityName: "Target",
      facts: { "us-gaap": { Revenues: { units: { USD: points } } } },
    };
    expect(annualSeries(f, "revenue", "27419").get(2024)?.end).toBe("2025-02-01");
    expect(annualSeries(f, "revenue", "27419").get(2023)?.end).toBe("2024-02-03");
    points.splice(0, 3, point("2024-01-29", "2025-01-26", 2025, "2025-02-28"));
    expect(annualSeries(f, "revenue", "9").get(2025)?.end).toBe("2025-01-26");
    points[0].form = "10-KT";
    expect(annualSeries(f, "revenue", "9").size).toBe(0);
  });
  it("rejects a single balance and fiscal gaps", async () => {
    expect(returnOnAverage(1, 3, undefined)).toBeUndefined();
    const r = await changed((f) => {
      for (const item of Object.values(f.facts["us-gaap"]))
        for (const u of Object.keys(item.units))
          item.units[u] = item.units[u].filter((p) => !p.end.startsWith("2024"));
    });
    expect(byKey("ratio.revenueGrowth.FY2025", r)).toBeUndefined();
    expect(r.quality!.available).toBeLessThan(9);
  });
  it("reconciles equivalent restatements and flags incompatible concepts", () => {
    const f = acmeFacts(),
      tags = f.facts["us-gaap"];
    const row = tags.RevenueFromContractWithCustomerExcludingAssessedTax.units.USD[0];
    tags.Revenues = { units: { USD: [{ ...row, val: 1e9 }] } };
    expect(annualSeries(f, "revenue", "1").get(2023)?.value).toBe(1010e6);
    tags.RevenueFromContractWithCustomerIncludingAssessedTax = {
      units: { USD: [{ ...row, filed: "2026-01-01", val: 1200e6 }] },
    };
    const warnings: string[] = [];
    expect(annualSeries(f, "revenue", "1", warnings).has(2023)).toBe(false);
    expect(warnings.length).toBeGreaterThan(0);
  });
  it("reconstructs fiscal Q4 and trailing earnings with complete inputs", () => {
    const q = demo.quarters.find((q) => q.label === "Q4 FY2025")!;
    expect(q.derivedItems).toEqual(["netIncome"]);
    const source = demo.facts.find((f) => f.id === q.factIds.netIncome)!.source;
    expect(source.start).toBe("2025-10-01");
    expect(source.inputs).toHaveLength(2);
    expect(byKey("netIncome.TTM")!.source.inputs).toHaveLength(4);
    const [year, nine] = source.inputs!.map((id) => Number(demo.facts.find((f) => f.id === id)!.value));
    expect(year - nine).toBe(q.netIncome);
  });
  it("flat leverage, issuance and missing balances are distinct", () => {
    const row = demo.annual.at(-1)!,
      prev = { ...row, fy: 2024, periodEnd: "2024-12-31" };
    const tests = piotroski({ ...row, issuance: 1 }, prev);
    expect(tests.find((t) => t.key === "noDilution")!.pass).toBe(false);
    expect(tests.find((t) => t.key === "leverageFalling")!.pass).toBe(false);
    expect(computeQuality(new FactStore(), "A", [row]).facts.accruals).toBeUndefined();
  });
});
describe("Market and comparison eligibility", () => {
  it("three closes never create annual metrics", async () => {
    const r = await run({
      loadPrices: async () => ({
        currency: "USD",
        basis: "raw",
        asOf: "2026-12-03",
        points: [100, 105, 115].map((close, i) => ({ date: "2026-12-0" + (i + 1), close })),
        provider: "test",
        url: "",
      }),
    });
    expect(byKey("price.return1y", r)).toBeUndefined();
    expect(byKey("price.vol1y", r)).toBeUndefined();
    expect(r.warnings.join(" ")).toContain("One-year");
  });
  it("replays market history with dates and preserves raw vs adjusted prices", async () => {
    const series = acmePrices().map((p, i) => ({ ...p, adjusted: 100 + i, dividend: i === 10 ? 3 : 0 }));
    const r = await run({
      loadPrices: async () => ({
        currency: "USD",
        basis: "raw",
        points: series,
        asOf: "2026-12-06",
        provider: "Second",
        url: "",
        fallback: true,
      }),
    });
    expect(byKey("price.last", r)?.value).toBe(87);
    const history = byKey("price.history", r)!.source.series!;
    expect(history.at(-1)?.close).toBe(500);
    expect(byKey("price.return1y", r)?.value).toBeCloseTo(500 / history[0].close - 1);
    expect(r.warnings.join(" ")).toContain("Fallback provider");
    expect(clean([series[2], series[2], series[0]])).toEqual([series[0], series[2]]);
  });
  it.each(["stale", "split", "bank", "ADR", "multi", "stale shares", "missing price", "nonUSD quote"])(
    "holds back valuation for %s",
    async (mode) => {
      const src: Partial<DataSources> = {
        loadPrices: async (t) => {
          const px = (await fixtureSources.loadPrices(t))!;
          if (mode === "missing price") throw Error("partial");
          if (mode === "stale") px.asOf = "2027-01-01";
          if (mode === "split") px.splitDates = ["2026-11-15"];
          if (mode === "nonUSD quote") px.currency = "EUR";
          return px;
        },
        loadSubmissions: async (cik) => {
          const s = await fixtureSources.loadSubmissions(cik);
          if (mode === "bank") s.sic = "6021";
          if (mode === "ADR") s.name = "Acme ADR";
          if (mode === "multi") s.tickers = ["ACME", "ACME.B"];
          return s;
        },
        loadCompanyFacts: async () => {
          const f = acmeFacts();
          if (mode === "stale shares")
            f.facts.dei.EntityCommonStockSharesOutstanding.units.shares.forEach(
              (p) => (p.end = "2025-12-31"),
            );
          return f;
        },
      };
      const r = await run(src);
      expect(r.valuation).toBeUndefined();
      expect(r.annual.length).toBeGreaterThan(0);
      expect(r.warnings.length).toBeGreaterThan(0);
      expect(byKey("marketCap", r)).toBeUndefined();
    },
  );
  it("keeps original foreign statement references without a USD calculation", async () => {
    const report = await changed((f) => {
      for (const { units } of Object.values(f.facts["us-gaap"])) {
        if (units.USD) {
          units.EUR = units.USD;
          delete units.USD;
        }
      }
    });
    expect(report.referenceOnly).toBe(true);
    expect(report.facts.length).toBeGreaterThan(3);
    expect(report.facts.every((f) => f.unit === "text" && String(f.value).startsWith("EUR "))).toBe(true);
    expect(report.valuation).toBeUndefined();
    expect(report.prices).toEqual([]);
    expect(toMarkdown(report)).toContain("EUR ");
    expect(importReport(JSON.parse(JSON.stringify(report)))).toMatchObject({
      referenceOnly: true,
      withheld: true,
    });
  });
  it("does not sum ambiguous equal counts or accept a current currency switch", () => {
    const f = acmeFacts(),
      shares = f.facts.dei.EntityCommonStockSharesOutstanding.units.shares;
    shares.push({ ...shares.at(-1)! });
    expect(latestSharesOutstanding(f, "1")).toBeUndefined();
    const units = f.facts["us-gaap"].Assets.units;
    units.EUR = [{ ...units.USD.at(-1)!, end: "2027-03-31" }];
    expect(hasUsdFinancials(f)).toBe(false);
  });
  it("excludes duplicate issuers, self and negative earnings", async () => {
    const r = await run({}, ["BETA", "ACME", "BETA"]);
    expect(r.peers.map((p) => p.ticker)).toEqual(["ACME", "BETA"]);
    expect(byKey("peerMedian.operatingMargin", r)).toBeUndefined();
    expect(byKey("peerMedian.pe")!.label).toContain("n=2");
    expect(matchTicker(await fixtureSources.loadTickers(), "ta")).toBeUndefined();
  });
  it("sensitivity center is identical for every rate and growth step, including invalid terminal assumptions", () => {
    const v = demo.valuation!;
    for (let b = 400; b <= 2500; b += 25)
      for (const term of [-0.02, 0, 0.025, 0.04, 0.06]) {
        const a = { ...v.assumptions, growth: 0.075, discountRate: b / 10000, terminalGrowth: term };
        expect(scenarioGrid(v, a)[2][2].value).toBe(dcfPerShare(v.fcf, v.netCash, v.shares, a));
        const g = impliedGrowth(v.fcf, v.enterpriseValue, a);
        if (g !== undefined)
          expect(dcfPerShare(v.fcf, v.netCash, v.shares, { ...a, growth: g })).toBeCloseTo(v.price, 6);
        else expect(a.discountRate <= a.terminalGrowth).toBe(true);
      }
    for (let b = -5000; b <= 10000; b += 25) {
      const a = { ...v.assumptions, discountRate: 0.0925, growth: b / 10000 };
      expect(scenarioGrid(v, a)[2][2].value).toBe(dcfPerShare(v.fcf, v.netCash, v.shares, a));
    }
  });
});
describe("Delivery and operational checks", () => {
  it("accounts for missing and untested issuers and fails a broken component mapping", async () => {
    const f = acmeFacts();
    f.facts["us-gaap"].Liabilities = {
      units: { USD: [{ ...f.facts["us-gaap"].StockholdersEquity.units.USD.at(-1)!, val: 5 }] },
    };
    expect(identityChecks("ACME", f, "1").find((c) => c.check.startsWith("Separate"))?.status).toBe("fail");
    const result = await runLiveChecks(["ACME", "BETA", "MISSING"], {
      loadTickers: fixtureSources.loadTickers,
      loadCompanyFacts: async (cik) => {
        if (+cik === 2) throw Error("network");
        return f;
      },
    });
    expect(result.tested).toBe(1);
    expect(result.complete).toBe(false);
    expect(result.checks.filter((c) => c.status === "untested")).toHaveLength(2);
  });
  it("reports terminal EOF, malformed data and a single terminal result", async () => {
    const parse = (line: string) =>
      readReport(new Response(line).body!, () => {}, new AbortController().signal);
    await expect(parse(" ")).rejects.toThrow(/ended/);
    await expect(parse("broken")).rejects.toThrow(/Malformed/);
    await expect(
      parse(JSON.stringify({ type: "result", report: demo }) + "\ninvalid"),
    ).resolves.toMatchObject({
      origin: "demo",
    });
  });
  it("terminates on timeout and aborts a pending shared provider once abandoned", async () => {
    await expect(readReport(new ReadableStream(), () => {}, AbortSignal.timeout(10))).rejects.toMatchObject({
      name: "TimeoutError",
    });
    const ctrl = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_: string, init: RequestInit) =>
          new Promise((_, reject) => {
            init.signal?.addEventListener("abort", () => reject(Error("cancelled")));
            setTimeout(() => ctrl.abort(), 5);
          }),
      ),
    );
    await expect(
      runs.run({ signal: ctrl.signal, id: "fixture" }, () => fetchCached("https://example.invalid/cancel")),
    ).rejects.toThrow();
  });
  it("coalesces simultaneous reads and bounds spending", async () => {
    const fetcher = vi.fn().mockImplementation(async () => Response.json({ value: 2 }));
    vi.stubGlobal("fetch", fetcher);
    const urls = Array.from({ length: 8 }, () => fetchCached("https://example.invalid/data"));
    expect(await Promise.all(urls)).toHaveLength(8);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await reserve("audit", 10, 1000, 7)).toBe(true);
    expect(await reserve("audit", 10, 1000, 4)).toBe(false);
  });
});

describe("Audit edge cases", () => {
  it("does not score sparse, loss-making issuers or recommend a position", async () => {
    const r = await changed((f) => {
      const tags = f.facts["us-gaap"];
      for (const k of Object.keys(tags)) if (k !== "NetIncomeLoss") delete tags[k];
      tags.NetIncomeLoss.units.USD.forEach((p) => (p.val = -Math.abs(p.val)));
    });
    expect(r.valuation).toBeUndefined();
    expect(r.quality?.scoreFactId).toBeUndefined();
    expect(r.note).not.toHaveProperty("stance");
    expect(r.note.summary).toContain("-$");
    expect(r.warnings.join(" ")).toContain("Latest annual data unavailable");
  });
  it("requires a matching submissions CIK", async () => {
    await expect(
      run({
        loadSubmissions: async (cik) => ({ ...(await fixtureSources.loadSubmissions(cik)), cik: "99" }),
      }),
    ).rejects.toThrow(/identity/);
  });
  it("rejects tampered quality results, valuation assumptions and mislinked rows", () => {
    const r = plain();
    r.quality.tests[0].label = "Excellent";
    expect(() => importReport(r)).toThrow();
    const v = plain();
    v.valuation.taxRate = 0;
    expect(() => importReport(v)).toThrow();
    const linked = plain();
    const last = linked.annual.at(-1);
    last.factIds.revenue = last.factIds.netIncome;
    last.revenue = last.netIncome;
    expect(() => importReport(linked)).toThrow();
  });
  it("forbids unsupported prior comparisons and stale peer bases", async () => {
    const r = await run(
      {
        loadPrices: async (t) => {
          const p = (await fixtureSources.loadPrices(t))!;
          if (t === "BETA") {
            p.points = p.points.slice(0, -12);
            p.asOf = p.points.at(-1)!.date;
          }
          return p;
        },
      },
      DEMO_PEERS,
    );
    expect(r.peers.find((p) => p.ticker === "BETA")?.pe).toBeDefined();
    expect(byKey("peerMedian.pe", r)).toBeUndefined();
  });
  it("accepts explicit discounts and refuses the opposite direction", () => {
    const f = { ...byKey("peerPremium.pe")!, value: -0.25 };
    const test = (label: string) =>
      checkNote(
        { ...demo.note, summary: "P/E trades at a 25% " + label + " [" + f.id + "].", sections: [] },
        { ...demo, facts: [f] },
      );
    expect(test("discount").issues).toHaveLength(0);
    expect(test("premium").status).toBe("review");
  });
  it("uses the supplied model only for ordering and publishes every eligible observation once", async () => {
    vi.mocked(jsonCall).mockImplementation(async (args) => {
      const input = JSON.parse(args.user);
      const sections = input.sections
        .map((s: { id: string; facts: { id: string }[] }) => ({ id: s.id, facts: s.facts.map((f) => f.id) }))
        .reverse();
      return { data: args.validate.parse({ sections }), model: "fixture", inputTokens: 3, outputTokens: 5 };
    });
    const r = await run({ loadNews: async () => undefined }, [], true);
    expect(jsonCall).toHaveBeenCalledTimes(1);
    expect(r.note.writer).toBe("llm");
    expect(r.check.status).toBe("consistent");
    expect(r.check.numbersVerified).toBe(demo.check.numbersVerified);
    expect(importReport(JSON.parse(JSON.stringify(r))).withheld).toBe(false);
  });
  it("separates an unavailable required mapping from checks that do not apply", async () => {
    const result = await runLiveChecks(["ACME"], {
      loadTickers: fixtureSources.loadTickers,
      loadCompanyFacts: async () => {
        const f = acmeFacts();
        delete f.facts["us-gaap"].Assets;
        return f;
      },
    });
    expect(result.complete).toBe(false);
    expect(result.checks.some((r) => r.status === "untested")).toBe(true);
    expect(result.checks.some((r) => r.status === "n/a")).toBe(true);
  });
});

describe("Filing presentation and scope", () => {
  it("uses co-reported totals for sales and the matching nine-month check without inferring gross profit", async () => {
    const report = await changed((f) => {
      const tags = f.facts["us-gaap"];
      tags.Revenues = structuredClone(tags.RevenueFromContractWithCustomerExcludingAssessedTax);
      for (const p of tags.Revenues.units.USD) p.val *= 1.1;
      const checked = identityChecks("ACME", f, "1");
      expect(checked.find((x) => x.check.startsWith("Q1"))?.status).toBe("pass");
      expect(annualSeries(f, "revenue", "1").get(2025)?.includesOtherIncome).toBe(true);
    });
    expect(report.annual.at(-1)?.revenue).toBeCloseTo(1650000000);
    expect(report.annual.at(-1)?.grossProfit).toBeUndefined();
  });
  it("does not count an old nine-month series as current coverage", () => {
    const f = acmeFacts();
    const sales = f.facts["us-gaap"].RevenueFromContractWithCustomerExcludingAssessedTax;
    sales.units.USD = sales.units.USD.filter((p) => p.form === "10-K" || p.end < "2025-01-01");
    const check = identityChecks("ACME", f, "1").find((x) => x.check.startsWith("Q1"));
    expect(check?.status).toBe("n/a");
    expect(check?.detail).toContain("2024-09-30");
  });
  it("does not treat different accessions as evidence of separately disclosed contract sales", () => {
    const f = acmeFacts(),
      t = f.facts["us-gaap"];
    const p = t.RevenueFromContractWithCustomerExcludingAssessedTax.units.USD.find(
      (x) => x.start === "2025-01-01" && x.end === "2025-12-31",
    )!;
    t.Revenues = { units: { USD: [{ ...p, accn: "0000000001-26-000099", val: p.val + 1 }] } };
    expect(annualSeries(f, "revenue", "1").get(2025)).toBeUndefined();
  });
  it("preserves parent earnings and uses diluted common earnings for the EPS check", async () => {
    const report = await changed((f) => {
      const t = f.facts["us-gaap"];
      const p = t.NetIncomeLoss.units.USD.find((x) => x.end === "2025-12-31")!;
      t.ProfitLoss = { units: { USD: [{ ...p, val: 430000000 }] } };
      t.NetIncomeLossAvailableToCommonStockholdersBasic = { units: { USD: [{ ...p, val: 365000000 }] } };
      t.NetIncomeLossAvailableToCommonStockholdersDiluted = { units: { USD: [{ ...p }] } };
      p.val = 396000000;
      expect(identityChecks("ACME", f, "1").find((x) => x.check.includes("EPS"))?.status).toBe("pass");
    });
    expect(report.annual.at(-1)?.netIncome).toBe(396000000);
  });
  it("keeps parent equity distinct from consolidated equity for the balance sheet", async () => {
    const report = await changed((f) => {
      const t = f.facts["us-gaap"];
      t.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest = {
        units: { USD: [{ ...t.StockholdersEquity.units.USD.at(-1)!, val: 1900000000 }] },
      };
    });
    expect(report.annual.at(-1)).toMatchObject({ equity: 1800000000, totalLiabilities: 1100000000 });
  });
  it("withholds inferred liabilities when separately redeemable equity is present", async () => {
    const report = await changed((f) => {
      const t = f.facts["us-gaap"];
      t.RedeemableNoncontrollingInterestEquityCarryingAmount = {
        units: { USD: [{ ...t.StockholdersEquity.units.USD.at(-1)!, val: 900000 }] },
      };
    });
    expect(report.annual.at(-1)?.totalLiabilities).toBeUndefined();
  });
  it("keeps quarterly-only issuers out of annual and valuation calculations", async () => {
    const report = await changed((f) => {
      const t = f.facts["us-gaap"];
      for (const measure of Object.values(t))
        for (const [u, rows] of Object.entries(measure.units))
          measure.units[u] = rows.filter((p) => p.form === "10-Q");
      t.LiabilitiesAndStockholdersEquity = structuredClone(t.Assets);
      const checked = identityChecks("ACME", f, "1");
      expect(checked.find((x) => x.check.startsWith("Assets"))?.status).toBe("pass");
      expect(checked.find((x) => x.check.startsWith("Annual"))?.status).toBe("n/a");
      expect(checked.some((x) => x.status === "untested")).toBe(false);
      const noIncome = structuredClone(f);
      delete noIncome.facts["us-gaap"].NetIncomeLoss;
      expect(identityChecks("ACME", noIncome, "1").some((x) => x.status === "untested")).toBe(true);
    });
    expect(report.referenceOnly).toBe(true);
    expect(report.annual).toHaveLength(0);
    expect(report.valuation).toBeUndefined();
    expect(report.warnings.join(" ")).toContain("2026-09-30");
    expect(
      report.facts.every(
        (f) => f.source.end === "2026-09-30" && (!f.source.start || f.source.start === "2026-07-01"),
      ),
    ).toBe(true);
    expect(importReport(JSON.parse(JSON.stringify(report))).referenceOnly).toBe(true);
  });
});
