import { describe, expect, it } from "vitest";
import { dcf, dcfPerShare, impliedGrowth } from "@/lib/finance/valuation";
import { piotroski, computeQuality } from "@/lib/finance/quality";
import { FactStore } from "@/lib/facts";
import { looksLikeHtml, parseYahooChart } from "@/lib/market/prices";
import { runResearch } from "@/lib/pipeline";
import { demoSources, DEMO_PEERS } from "@/lib/evals/fixtures";
import type { AnnualRow } from "@/lib/types";

describe("discounted cash flow", () => {
  it("matches a hand-worked one-year model", () => {
    // FCF 100 grows 10% to 110 in year 1. PV = 110 / 1.1 = 100.
    // Terminal = 110 x 1.02 / (0.10 - 0.02) = 1402.5, PV = 1275.
    const r = dcf(100, { growth: 0.1, discountRate: 0.1, terminalGrowth: 0.02, years: 1 })!;
    expect(r.pvForecast).toBeCloseTo(100, 9);
    expect(r.pvTerminal).toBeCloseTo(1275, 9);
    expect(r.enterpriseValue).toBeCloseTo(1375, 9);
    expect(r.terminalShare).toBeCloseTo(1275 / 1375, 9);
  });

  it("with zero growth everywhere equals a perpetuity", () => {
    // Constant FCF of 50 at 8% for ever is worth 50 / 0.08 = 625, whatever the forecast length.
    for (const years of [1, 5, 10]) {
      expect(dcf(50, { growth: 0, discountRate: 0.08, terminalGrowth: 0, years })!.enterpriseValue).toBeCloseTo(
        625,
        6,
      );
    }
  });

  it("refuses a terminal growth at or above the discount rate", () => {
    expect(dcf(100, { growth: 0.05, discountRate: 0.05, terminalGrowth: 0.05, years: 10 })).toBeUndefined();
  });

  it("adds net cash and divides by shares", () => {
    const a = { growth: 0, discountRate: 0.08, terminalGrowth: 0, years: 5 };
    expect(dcfPerShare(50, 75, 10, a)).toBeCloseTo((625 + 75) / 10, 6);
    expect(dcfPerShare(50, 75, 0, a)).toBeUndefined();
  });

  it("reverse DCF recovers the growth rate that produced a value", () => {
    const a = { discountRate: 0.09, terminalGrowth: 0.025, years: 10 };
    for (const g of [-0.05, 0, 0.073, 0.2]) {
      const ev = dcf(380e6, { ...a, growth: g })!.enterpriseValue;
      expect(impliedGrowth(380e6, ev, a)).toBeCloseTo(g, 6);
    }
  });

  it("reverse DCF gives no answer for negative cash flow or an unreachable value", () => {
    const a = { discountRate: 0.09, terminalGrowth: 0.025, years: 10 };
    expect(impliedGrowth(-10, 1000, a)).toBeUndefined();
    expect(impliedGrowth(1, 1e15, a)).toBeUndefined();
  });
});

const row = (fy: number, o: Partial<AnnualRow>): AnnualRow => ({
  fy,
  periodEnd: `${fy}-12-31`,
  factIds: Object.fromEntries(Object.keys(o).map((k) => [k, `${k}${fy}`])),
  ...o,
});

describe("Piotroski F-score", () => {
  const prev = row(2024, {
    revenue: 1000,
    grossProfit: 400,
    netIncome: 80,
    operatingCashFlow: 90,
    totalAssets: 1000,
    longTermDebt: 300,
    currentAssets: 300,
    currentLiabilities: 200,
    dilutedShares: 100,
  });

  it("passes all nine tests for an improving company", () => {
    const cur = row(2025, {
      revenue: 1200,
      grossProfit: 504,
      netIncome: 110,
      operatingCashFlow: 150,
      totalAssets: 1100,
      longTermDebt: 250,
      currentAssets: 360,
      currentLiabilities: 200,
      dilutedShares: 99,
    });
    const t = piotroski(cur, prev);
    expect(t).toHaveLength(9);
    expect(t.filter((x) => x.pass).map((x) => x.key)).toHaveLength(9);
  });

  it("fails each test when the opposite happens", () => {
    const cur = row(2025, {
      revenue: 900,
      grossProfit: 300,
      netIncome: -20,
      operatingCashFlow: -30,
      totalAssets: 1100,
      longTermDebt: 500,
      currentAssets: 200,
      currentLiabilities: 250,
      dilutedShares: 120,
    });
    const t = piotroski(cur, prev);
    expect(t.filter((x) => x.pass === false)).toHaveLength(9);
  });

  it("marks tests as unknown when data is missing and does not score too few", () => {
    const cur = row(2025, { revenue: 1200, netIncome: 110 });
    const store = new FactStore();
    const { result, facts } = computeQuality(store, "T", [prev, cur]);
    expect(result!.available).toBeLessThan(7);
    expect(facts.fScore).toBeUndefined();
    expect(result!.tests.some((x) => x.pass === undefined)).toBe(true);
  });

  it("allows tiny rounding in the diluted share count", () => {
    const cur = row(2025, { dilutedShares: 100.3 });
    expect(piotroski(cur, prev).find((x) => x.key === "noDilution")!.pass).toBe(true);
  });

  it("stores the accruals ratio on average assets", () => {
    const cur = row(2025, { netIncome: 110, operatingCashFlow: 150, totalAssets: 1100 });
    const store = new FactStore();
    const prior = structuredClone(prev);
    for (const r of [prior, cur]) {
      for (const metric of ["operatingCashFlow", "totalAssets", "netIncome"] as const) {
        r.factIds[metric] = store.add("T." + metric + "." + r.fy, metric, r[metric]!, "USD", {
          kind: "sec-xbrl",
          title: "Test",
          provider: "Fixture",
          end: r.periodEnd,
        }).id;
      }
    }
    const { facts } = computeQuality(store, "T", [prior, cur]);
    expect(facts.accruals?.source.inputs?.map((id) => store.get(id)?.value)).toEqual([110, 150, 1100, 1000]);
    expect(facts.accruals!.value as number).toBeCloseTo((110 - 150) / 1050, 9);
    expect(facts.cashConversion!.value as number).toBeCloseTo(150 / 110, 9);
  });
});

describe("price sources", () => {
  it("parses the Yahoo chart feed, keeping raw and adjusted closes separate", () => {
    const body = {
      chart: {
        result: [
          {
            timestamp: [1765152000, 1765238400, 1765324800],
            indicators: { quote: [{ close: [10, 11, 12] }], adjclose: [{ adjclose: [9.5, null, 11.5] }] },
          },
        ],
      },
    };
    const pts = parseYahooChart(body);
    expect(pts).toEqual([
      { date: "2025-12-08", close: 10, adjusted: 9.5 },
      { date: "2025-12-09", close: 11 },
      { date: "2025-12-10", close: 12, adjusted: 11.5 },
    ]);
    expect(parseYahooChart({})).toEqual([]);
  });

  it("spots the web page Stooq sends instead of a CSV", () => {
    expect(looksLikeHtml("<!DOCTYPE html><html>")).toBe(true);
    expect(looksLikeHtml("Date,Open,High,Low,Close,Volume\n2025-01-02,1,2,1,2,100")).toBe(false);
  });
});

describe("valuation and quality in the full demo report", async () => {
  const r = await runResearch("ACME", () => {}, {
    sources: demoSources(),
    useLlm: false,
    peerTickers: DEMO_PEERS,
  });
  it("adds enterprise value as market cap plus debt minus cash", () => {
    const v = r.valuation!;
    expect(v.enterpriseValue).toBeCloseTo(v.marketCap + v.debt - v.cash, 0);
  });
  it("finds the implied growth that reproduces enterprise value", () => {
    const v = r.valuation!;
    const ev = dcf(v.fcf, { ...v.assumptions, growth: v.impliedGrowth! })!.enterpriseValue;
    expect(ev / v.enterpriseValue).toBeCloseTo(1, 6);
  });
  it("writes valuation and quality sentences that pass the fact-checker", () => {
    const ids = r.note.sections.map((s) => s.id);
    expect(ids).toContain("quality");
    expect(r.note.sections.find((s) => s.id === "valuation")!.paragraphs[0].text).toMatch(
      /reverse discounted cash flow/,
    );
    expect(r.check.status).toBe("consistent");
    expect(r.check.issues).toEqual([]);
  });
  it("scores the demo company's quality tests", () => {
    expect(r.quality!.available).toBe(9);
    expect(r.quality!.scoreFactId).toBeDefined();
  });
});
