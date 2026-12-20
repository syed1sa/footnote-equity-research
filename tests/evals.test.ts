import { describe, expect, it } from "vitest";
import { runOfflineEvals } from "@/lib/evals/cases";
import { extractNumbers, numberMatchesFact } from "@/lib/checker";
import { parseRss } from "@/lib/news/news";
import { parseStooqCsv, parseFmp, parseTiingo } from "@/lib/market/prices";
import { fiscalYearOf } from "@/lib/sec/xbrl";
import { matchTicker, parseTickerFile } from "@/lib/sec/edgar";
import type { Fact } from "@/lib/types";

describe("offline evaluation suite", async () => {
  const results = await runOfflineEvals();
  for (const c of results.cases) {
    it(`${c.group}: ${c.name}`, () => {
      expect(c.pass, `expected ${c.expected}, got ${c.actual}`).toBe(true);
    });
  }
});

describe("number extraction", () => {
  it("reads money, percent and multiples with scale", () => {
    const n = extractNumbers("Revenue was $130.50B, up 114.2%, and trades at 45.3x earnings [F1].");
    expect(n.map((x) => [x.kind, Math.round(x.value)])).toEqual([
      ["money", 130_500_000_000],
      ["percent", 114],
      ["multiple", 45],
    ]);
  });
  it("ignores years, fiscal labels, dates and citations", () => {
    expect(
      extractNumbers("In FY2025 and Q3 FY2026 (filed 2026-02-25, see [F12]) over a 52-week window in 2024."),
    ).toEqual([]);
  });
  it("matches a rounded figure to the fact", () => {
    const f = {
      id: "F1",
      key: "k",
      label: "Revenue",
      value: 130_497_000_000,
      unit: "USD",
      source: { kind: "sec-xbrl", provider: "x", title: "x" },
    } as Fact;
    expect(numberMatchesFact(extractNumbers("$130.5B")[0], f)).toBe(true);
    expect(numberMatchesFact(extractNumbers("$130.50B")[0], f)).toBe(true);
    expect(numberMatchesFact(extractNumbers("$131.5B")[0], f)).toBe(false);
  });
});

describe("parsers", () => {
  it("parses the SEC ticker file and matches by ticker or name", () => {
    const entries = parseTickerFile({
      fields: ["cik", "name", "ticker", "exchange"],
      data: [[1045810, "NVIDIA CORP", "NVDA", "Nasdaq"]],
    });
    expect(entries[0].cik).toBe("0001045810");
    expect(matchTicker(entries, "nvda")?.name).toBe("NVIDIA CORP");
    expect(matchTicker(entries, "nvidia")?.ticker).toBe("NVDA");
  });
  it("labels 52/53-week years ending in early January as the prior year", () => {
    expect(fiscalYearOf("2025-01-26")).toBe(2025);
    expect(fiscalYearOf("2025-01-03")).toBe(2024);
    expect(fiscalYearOf("2025-09-27")).toBe(2025);
  });
  it("parses Google News RSS and strips the publisher suffix", () => {
    const xml = `<rss><channel><item><title>Big chip news - Example Wire</title><link>https://x.test/a</link><pubDate>Thu, 10 Dec 2026 12:00:00 GMT</pubDate><source url="https://x.test">Example Wire</source></item></channel></rss>`;
    expect(parseRss(xml)[0]).toMatchObject({
      title: "Big chip news",
      publisher: "Example Wire",
      url: "https://x.test/a",
    });
  });
  it("parses price feeds", () => {
    expect(
      parseStooqCsv("Date,Open,High,Low,Close,Volume\n2026-12-10,1,1,1,10.5,100\n2026-12-11,1,1,1,11,100"),
    ).toHaveLength(2);
    expect(parseFmp([{ date: "2026-12-11", price: 10 }])[0].close).toBe(10);
    expect(parseFmp({ historical: [{ date: "2026-12-11", close: 9 }] })[0].close).toBe(9);
    expect(parseTiingo([{ date: "2026-12-11T00:00:00.000Z", close: 10, adjClose: 9.5 }])[0]).toEqual({
      date: "2026-12-11",
      close: 10,
      adjusted: 9.5,
    });
  });
});

describe("live accounting checks (run on the offline company)", async () => {
  const { identityChecks } = await import("@/lib/evals/live");
  const { acmeFacts } = await import("@/lib/evals/fixtures");
  const checks = identityChecks("ACME", acmeFacts(), "0000000001");
  it("balance sheet identity passes", () => {
    expect(checks.find((c) => c.check.startsWith("Assets"))?.status).toBe("pass");
  });
  it("three quarters add up to the nine-month total", () => {
    expect(checks.find((c) => c.check.startsWith("Q1"))?.status).toBe("pass");
  });
  it("marks a check not applicable when inputs are missing", () => {
    expect(checks.find((c) => c.check.startsWith("Gross"))?.status).toBe("n/a");
  });
});
