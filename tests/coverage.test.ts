import { headlineTopic } from "@/lib/news/topics";
import { nativePeer, translatedBorrowings } from "@/lib/sec/supplement";
import { createHash } from "node:crypto";
import { checkEvaluationAccess, checkAccess, login } from "@/lib/guard";
import { describe, expect, it, afterEach, vi } from "vitest";
import { z } from "zod";
import { FactStore } from "@/lib/facts";
import { acmeFacts, fixtureSources } from "@/lib/evals/fixtures";
import { runResearch } from "@/lib/pipeline";
import { buildFinancials } from "@/lib/finance/statements";
import { scenarioValue, scenarioGrid } from "@/lib/finance/valuation";
import { EQUITY_RATES } from "@/lib/finance/equity";
import { importReport } from "@/lib/import";
import { toMarkdown } from "@/lib/export";
import { completedDays, parseSession } from "@/lib/market/prices";
import { attachSecurity, issuerDollars } from "@/lib/sec/supplement";
import { resolveDebt } from "@/lib/sec/presented-debt";
import { readInline, reported, loadInline } from "@/lib/sec/inline";
import { freeModel, gatewayJson } from "@/lib/gateway";
import { runs } from "@/lib/runtime";
import type { CompanyProfile } from "@/lib/types";

const file = () => acmeFacts();
const altered = async (mutate: (f: ReturnType<typeof file>) => void) => {
  const f = file();
  mutate(f);
  return runResearch("ACME", () => {}, {
    sources: { ...fixtureSources, loadCompanyFacts: async () => f },
    peerTickers: [],
    useLlm: false,
  });
};
const noInterest = () =>
  altered((f) => {
    delete f.facts["us-gaap"].InterestPaidNet;
    delete f.facts["us-gaap"].InterestPaid;
  });
describe("Separate equity scenarios", () => {
  it("discounts post-interest cash flow with no enterprise bridge", async () => {
    const r = await noInterest();
    expect(r.valuation).toBeUndefined();
    const m = r.equityModel!;
    expect(m.kind).toBe("cash");
    expect(m.base).toBeCloseTo(3.8);
    const a = { ...EQUITY_RATES, growth: m.impliedGrowth! };
    expect(scenarioValue(m, a)).toBeCloseTo(m.price, 6);
    expect(scenarioGrid(m, a)[2][2].value).toBeCloseTo(m.price, 6);
    expect(toMarkdown(r)).toContain("cost of equity");
    expect(importReport({ ...r, scenario: a }).equityModel).toEqual(m);
  });
  it("excludes non-positive cash flows from both models", async () => {
    const r = await altered((f) => {
      for (const p of f.facts["us-gaap"].NetCashProvidedByUsedInOperatingActivities.units.USD) p.val = -1;
    });
    expect(r.valuation).toBeUndefined();
    expect(r.equityModel).toBeUndefined();
  });
  it("will not publish a second model or accept edited per-share inputs", async () => {
    const r = await noInterest(),
      m = r.equityModel!;
    for (const patch of [
      { base: 42 },
      { kind: "book" },
      { priceDate: "2005-01-01" },
      { impliedGrowth: 0.44 },
      { factIds: { ...m.factIds, price: "F1" } },
    ])
      expect(() => importReport({ ...r, equityModel: { ...m, ...patch } })).toThrow();
    expect(() => importReport({ ...r, bookMultiple: 1 })).toThrow();
  });
  it("a partial debt presentation never infers a missing loan is zero", async () => {
    const r = await altered((f) => {
      delete f.facts["us-gaap"].ShortTermBorrowings;
    });
    expect(r.valuation).toBeUndefined();
    expect(r.facts.some((f) => f.key.endsWith(".enterpriseValue"))).toBe(false);
    expect(r.equityModel?.kind).toBe("cash");
  });
  it("requires reconciled liabilities before counting a single current debt line", () => {
    const f = file(),
      tags = f.facts["us-gaap"];
    f.cik = 789019;
    const store = new FactStore(),
      fin = buildFinancials(f, "ACME", "1", store);
    const p = { end: "2026-09-30", val: 4, accn: "same", form: "10-Q", filed: "2026-10-31" };
    for (const k of [
      "LongTermDebtCurrent",
      "AccountsPayableCurrent",
      "EmployeeRelatedLiabilitiesCurrent",
      "AccruedIncomeTaxesCurrent",
      "ContractWithCustomerLiabilityCurrent",
      "OtherLiabilitiesCurrent",
      "CashAndCashEquivalentsAtCarryingValue",
      "LongTermDebtNoncurrent",
      "LiabilitiesCurrent",
    ])
      tags[k] = { units: { USD: [{ ...p }] } };
    delete tags.ShortTermBorrowings;
    fin.latestBalance = { end: p.end };
    resolveDebt(f, fin, store, "ACME");
    expect(fin.latestBalance.presentedCurrent).toBeUndefined();
    tags.LiabilitiesCurrent.units.USD[0].val = 24;
    resolveDebt(f, fin, store, "ACME");
    expect(fin.latestBalance.presentedCurrent?.value).toBe(4);
  });
});

const profile: CompanyProfile = { cik: "1067983", ticker: "BRK-B", name: "Fixture", filings: [] };
const filing = {
  accession: "0001067983-26-123456",
  form: "10-Q",
  filed: "2026-11-01",
  reportDate: "2026-09-30",
  url: "https://www.sec.gov/Archives/edgar/data/1067983/000106798326123456/example.htm",
};
const head = '<xbrli:unit id="s"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit>';
const share = "dei:EntityCommonStockSharesOutstanding";
const row = (
  cls: string,
  n: string,
  id = "1067983",
  date = "2026-10-01",
) => `<xbrli:context id="${cls}"><xbrli:entity><xbrli:identifier>${id}</xbrli:identifier>
<xbrli:segment><xbrldi:explicitMember dimension="us-gaap:StatementClassOfStockAxis">us-gaap:CommonClass${cls}Member</xbrldi:explicitMember></xbrli:segment></xbrli:entity><xbrli:period><xbrli:instant>${date}</xbrli:instant></xbrli:period></xbrli:context>
<ix:nonFraction contextRef="${cls}" name="${share}" unitRef="s" scale="0" format="ixt:num-dot-decimal">${n}</ix:nonFraction>`;
const parse = (s: string) => readInline(head + s, profile.cik, new Set([share]));
function classes(s: string) {
  const f = file();
  f.cik = +profile.cik;
  const store = new FactStore(),
    fin = buildFinancials(f, "BRK-B", profile.cik, store);
  attachSecurity(profile, f, fin, store, { filing, rows: parse(s) });
  return { fin, store };
}
describe("Verified inline filings", () => {
  it("preserves dimensional cover counts and conversion ratios", () => {
    const { fin, store } = classes(row("A", "2") + row("B", "10,000"));
    expect(fin.sharesOutstanding?.value).toBe(13000);
    expect(fin.security).toBe("insurance");
    expect(store.getByKey("BRK-B.classRatio")?.value).toBe(1500);
  });
  it.each([
    row("A", "2"),
    row("A", "2") + row("B", "45", "9"),
    row("A", "2") + row("B", "99", "1067983", "2026-09-30"),
    row("A", "2") + row("B", "8") + row("C", "3"),
    row("A", "2") + row("B", "bad"),
  ])("rejects ambiguous or incomplete class data", (s) => {
    expect(classes(s).fin.security).toBeUndefined();
  });
  it("rejects wrong units, conflicts and consolidated amounts from a segment", () => {
    const rows = parse(row("A", "2"));
    expect(reported(rows, share, "2026-10-01", "shares", false)).toBeUndefined();
    expect(reported(rows, share, "2026-10-01", "USD", false, "us-gaap:CommonClassAMember")).toBeUndefined();
    expect(
      reported([...rows, { ...rows[0], value: 42 }], share, "2026-10-01", "shares", false, rows[0].member),
    ).toBeUndefined();
  });
  it("rejects untrusted links before sending SEC headers", async () => {
    await expect(
      loadInline(profile, { ...filing, url: "https://example.invalid/report.htm" }),
    ).rejects.toThrow("Invalid filing link");
    await expect(
      loadInline(profile, { ...filing, url: filing.url.replace("1067983/", "2/") }),
    ).rejects.toThrow();
  });
  it("declines an unbalanced issuer currency presentation", () => {
    const f = file();
    f.cik = 1046179;
    const rows = [
      "RevenueFromContractsWithCustomers",
      "ProfitLossAttributableToOwnersOfParent",
      "Assets",
      "EquityAndLiabilities",
    ].map((name, i) => ({
      concept: "ifrs-full:" + name,
      value: i + 1,
      member: "",
      unit: "USD",
      end: "2025-12-31",
      start: i < 2 ? "2025-01-01" : undefined,
    }));
    const d = { filing: { ...filing, form: "20-F", reportDate: "2025-12-31" }, rows };
    expect(issuerDollars(d, f)).toBeUndefined();
    rows[3].value = 3;
    expect(issuerDollars(d, f)?.facts["ifrs-full"].Assets.units.USD[0].val).toBe(3);
    rows[3].unit = "TWD";
    expect(issuerDollars(d, f)).toBeUndefined();
  });
});
describe("Timestamped market quotes", () => {
  const day = Date.parse("2026-12-18T21:00:00Z") / 1000;
  const meta = {
    regularMarketTime: day,
    regularMarketPrice: 123,
    currency: "USD",
    symbol: "AAPL",
    currentTradingPeriod: { regular: { start: day - 23400, end: day } },
  };
  it("discards a partially traded daily bar while retaining a timestamped session price", () => {
    const pts = [
      { date: "2026-12-17", close: 114 },
      { date: "2026-12-18", close: 123 },
    ];
    expect(completedDays(pts, meta, day * 1000 - 100)).toEqual(pts.slice(0, 1));
    expect(completedDays(pts, meta, day * 1000 + 1)).toEqual(pts);
    expect(parseSession(meta, "AAPL", day * 1000)?.price).toBe(123);
  });
  it("rejects the wrong security, currency, future and stale quotes", () => {
    expect(parseSession(meta, "GOOG", day * 1000)).toBeUndefined();
    expect(parseSession({ ...meta, currency: "EUR" }, "AAPL", day * 1000)).toBeUndefined();
    expect(parseSession(meta, "AAPL", day * 1000 - 61000)).toBeUndefined();
    expect(parseSession(meta, "AAPL", day * 1000 + 8 * 86400000)).toBeUndefined();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("never sends a prompt when the free model acquires a price", async () => {
  vi.stubEnv("FOOTNOTE_FREE_AI", "true");
  const transport = vi.fn(async () =>
    Response.json({ data: [{ id: freeModel, pricing: { input: "0.01", output: "0" } }] }),
  );
  vi.stubGlobal("fetch", transport);
  await expect(
    runs.run({ id: "test", signal: new AbortController().signal, oidc: "fixture" }, () =>
      gatewayJson({ user: "sample", system: "test", schema: {}, validate: z.object({}) }, 100),
    ),
  ).rejects.toThrow(/Free tier/);
  expect(transport).toHaveBeenCalledTimes(1);
});

it("limits scheduled access to the accounting panel and its own quota", async () => {
  const token = "a".repeat(64);
  vi.stubEnv("FOOTNOTE_CHECKS_HASH", createHash("sha256").update(token).digest("hex"));
  vi.stubEnv("FOOTNOTE_LIVE", "true");
  vi.stubEnv("SEC_USER_AGENT", "Footnote team@local.example");
  vi.stubEnv("ACCESS_CODE", "private");
  vi.stubEnv("FOOTNOTE_SUPABASE_URL", "https://demo.supabase.co");
  vi.stubEnv("FOOTNOTE_SUPABASE_KEY", "testing");
  vi.stubEnv("FOOTNOTE_COORDINATOR_TOKEN", "test");
  vi.stubEnv("REDIS_REST_URL", "");
  vi.stubEnv("REDIS_REST_TOKEN", "");
  vi.stubEnv("FOOTNOTE_ORIGIN", "https://test.example");
  const reserve = vi.fn(async () => Response.json({ value: true }));
  vi.stubGlobal("fetch", reserve);
  const request = (t: string, origin = "https://test.example") =>
    new Request("https://test.example/api/evals/live", {
      method: "POST",
      headers: { authorization: "Bearer " + t, origin },
    });
  expect((await checkEvaluationAccess(request("b".repeat(64))))?.status).toBe(401);
  expect((await checkEvaluationAccess(request(token, "https://other.example")))?.status).toBe(403);
  expect(await login(token)).toBeUndefined();
  expect(reserve).not.toHaveBeenCalled();
  expect(await checkEvaluationAccess(request(token))).toBeNull();
  expect(JSON.stringify(reserve.mock.calls[0])).toContain("scheduled-evaluations");
  expect((await checkAccess(request(token)))?.status).toBe(401);
  reserve.mockResolvedValueOnce(Response.json({ value: false }));
  expect((await checkEvaluationAccess(request(token)))?.status).toBe(429);
  vi.stubEnv("FOOTNOTE_CHECKS_HASH", "");
  expect((await checkEvaluationAccess(request(token)))?.status).toBe(401);
});

it("uses an independently timestamped snapshot when the intraday feed fails", async () => {
  const session = {
    price: 101.5,
    time: "2026-12-18T21:00:00.000Z",
    url: "https://finance.yahoo.com/quote/ACME/",
  };
  const r = await runResearch("ACME", () => {}, {
    sources: {
      ...fixtureSources,
      loadSession: async () => {
        throw Error("timeout");
      },
      loadPrices: async (t) => {
        const history = await fixtureSources.loadPrices(t);
        return history && { ...history, session };
      },
    },
    peerTickers: [],
    useLlm: false,
  });
  expect(r.facts.find((f) => f.key === "ACME.price.session")?.value).toEqual(101.5);
  expect(r.valuation?.price).toEqual(r.prices.at(-1)?.close);
});

it("validates a zero-cost gateway response before using it", async () => {
  vi.stubEnv("FOOTNOTE_FREE_AI", "true");
  const transport = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [{ id: freeModel, pricing: { input: "0", output: "0" } }] }))
    .mockResolvedValueOnce(
      Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"order":[1,0]}' } }] }),
    );
  vi.stubGlobal("fetch", transport);
  const r = await runs.run({ id: "test", signal: new AbortController().signal, oidc: "fixture" }, () =>
    gatewayJson(
      { user: "sample", system: "order", schema: {}, validate: z.object({ order: z.array(z.number()) }) },
      100,
    ),
  );
  expect(r.data.order).toEqual([1, 0]);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(transport.mock.calls[1][1].redirect).toEqual("error");
});

it("groups identifiable headline topics locally", () => {
  expect(headlineTopic("Stock rises after earnings")).toBe("Results & guidance");
  expect(headlineTopic("Company announces a share buyback")).toBe("Dividends & buybacks");
  expect(headlineTopic("Review of court ruling")).toBe("Legal & policy");
  expect(headlineTopic("What to know today")).toBe("Other headlines");
});

it("requires a reconciled noncurrent subtotal, leaving leases outside the bonds and loans sum", () => {
  const end = "2025-12-31";
  const entries = [
    "NoncurrentPortionOfNoncurrentBondsIssued",
    "LongtermBorrowings",
    "NoncurrentWarrantLiability",
    "DeferredTaxLiabilities",
    "NoncurrentLeaseLiabilities",
    "NoncurrentRecognisedLiabilitiesDefinedBenefitPlan",
    "OtherNoncurrentLiabilities",
    "NoncurrentLiabilities",
  ];
  const rows = entries.map((t, i) => ({
    concept: "ifrs-full:" + t,
    unit: "USD",
    value: [40, 20, 1, 6, 14, 4, 15, 100][i],
    end,
    member: "",
  }));
  const d = { filing: { ...filing, form: "20-F", reportDate: end }, rows };
  const get = () => translatedBorrowings(d, new FactStore(), "TSM.longTermDebt.FY2025", end, "FY2025");
  expect(get()?.value).toBe(60);
  rows[6].value++;
  expect(get()).toBeUndefined();
  rows[6].value--;
  rows[4].unit = "TWD";
  expect(get()).toBeUndefined();
});

it("only compares same-period, same-currency native margins for a verified issuer", () => {
  const end = "2025-12-31";
  const rows = ["Revenue", "ProfitLossFromOperatingActivities"].map((tag, i) => ({
    concept: "ifrs-full:" + tag,
    unit: "TWD",
    value: i ? 15 : 100,
    start: "2025-01-01",
    end,
    member: "",
  }));
  const doc = { filing: { ...filing, form: "20-F", reportDate: end }, rows };
  const p = { ...profile, cik: "1033767", ticker: "UMC" };
  expect(nativePeer(p, doc, new FactStore())?.operatingMargin).toBe(0.15);
  expect(nativePeer({ ...p, cik: "123" }, doc, new FactStore())).toBeUndefined();
  rows[1].unit = "USD";
  expect(nativePeer(p, doc, new FactStore())).toBeUndefined();
});
