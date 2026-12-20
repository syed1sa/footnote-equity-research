import { afterEach, describe, expect, it } from "vitest";
import { checkNote, extractNumbers, splitSentences } from "@/lib/checker";
import { cagr, growth, returnOnAverage, trailingFour } from "@/lib/finance/math";
import { quarterlySeries, annualSeries } from "@/lib/sec/xbrl";
import { dedupeNews } from "@/lib/news/news";
import { toCsv, toMarkdown } from "@/lib/export";
import { checkAccess, login, logout, sessionCookie } from "@/lib/guard";
import { runResearch, PipelineError } from "@/lib/pipeline";
import { fixtureSources, DEMO_PEERS } from "@/lib/evals/fixtures";
import type { CompanyFactsFile, XbrlPoint } from "@/lib/sec/edgar";
import type { Fact, ResearchNote } from "@/lib/types";

const fact = (id: string, value: number, unit: Fact["unit"], label = "x"): Fact => ({
  id,
  key: id,
  label,
  value,
  unit,
  source: { kind: "computed", provider: "test", title: "test", formula: "test", inputs: ["F0"] },
});
const note = (text: string): ResearchNote => ({
  headline: "h",
  summary: "Summary [F1].",
  sections: [{ id: "s", title: "s", paragraphs: [{ text }] }],
  writer: "template",
});
const ctx = (facts: Fact[]) => ({ facts: [fact("F1", 1, "count"), ...facts], news: [], filings: [] });

describe("fact-checker edge cases", () => {
  it("reads percentage points as a margin change", () => {
    const r = checkNote(
      note("Operating margin rose 2.5 percentage points [F2]."),
      ctx([fact("F2", 0.025, "percent")]),
    );
    expect(r.issues).toEqual([]);
    expect(r.numbersVerified).toBe(1);
  });
  it("matches negative figures and written-out scales", () => {
    const r = checkNote(
      note("The operating margin was -2.0% [F2] on revenue of 2.4 billion dollars [F3]."),
      ctx([fact("F2", -0.02, "percent"), fact("F3", 2.4e9, "USD")]),
    );
    expect(r.issues).toEqual([]);
  });
  it("reads thousands separators", () => {
    expect(extractNumbers("$1,234.5M")[0].value).toBeCloseTo(1_234_500_000);
  });
  it("flags a figure with no citation as an error", () => {
    const r = checkNote(note("Revenue was $1.50B."), ctx([]));
    expect(r.issues[0]).toMatchObject({ severity: "error" });
  });
  it("flags a wrong figure even when the citation is real", () => {
    const r = checkNote(note("Revenue was $1.60B [F2]."), ctx([fact("F2", 1.5e9, "USD")]));
    expect(r.issues[0]?.message).toContain("does not match");
  });
  it("points to the right fact when the citation is wrong", () => {
    const r = checkNote(
      note("Net income was $360.0M [F2]."),
      ctx([fact("F2", 1.5e9, "USD"), fact("F3", 3.6e8, "USD", "Net income")]),
    );
    expect(r.issues[0]).toMatchObject({ severity: "warning" });
    expect(r.issues[0].message).toContain("F3");
  });
  it("does not split sentences after company abbreviations", () => {
    expect(splitSentences("Acme Inc. (ACME) grew. Beta Corp. did not.")).toEqual([
      "Acme Inc. (ACME) grew.",
      "Beta Corp. did not.",
    ]);
  });
});

describe("financial maths edge cases", () => {
  it("growth from a loss uses the absolute base", () => {
    expect(growth(50, -100)).toBeCloseTo(1.5);
  });
  it("CAGR is undefined when the start is not positive", () => {
    expect(cagr(100, -5, 3)).toBeUndefined();
  });
  it("return on average balance", () => {
    expect(returnOnAverage(10, 120, 80)).toBeCloseTo(0.1);
  });
  it("trailing twelve months needs four consecutive quarters", () => {
    const q = (end: string) => ({ end, value: 1 });
    expect(trailingFour([q("2025-03-31"), q("2025-06-30"), q("2025-09-30"), q("2025-12-31")])?.value).toBe(4);
    expect(trailingFour([q("2024-12-31"), q("2025-06-30"), q("2025-09-30"), q("2025-12-31")])).toBeUndefined();
  });
});

describe("fiscal years that end in January (NVIDIA-style calendar)", () => {
  const M = 1e6;
  const p = (val: number, start: string, end: string, form: string, filed: string): XbrlPoint => ({
    val: val * M,
    start,
    end,
    form,
    filed,
    accn: `0000000009-${filed.slice(2, 4)}-${start.slice(5, 7)}${end.slice(5, 7)}`,
  });
  const facts: CompanyFactsFile = {
    cik: 9,
    entityName: "Jan Co",
    facts: {
      "us-gaap": {
        Revenues: {
          units: {
            USD: [
              p(1000, "2024-01-29", "2025-01-26", "10-K", "2025-02-26"),
              p(260, "2025-01-27", "2025-04-27", "10-Q", "2025-05-28"),
              p(280, "2025-04-28", "2025-07-27", "10-Q", "2025-08-27"),
              p(300, "2025-07-28", "2025-10-26", "10-Q", "2025-11-19"),
              p(840, "2025-01-27", "2025-10-26", "10-Q", "2025-11-19"),
              p(1200, "2025-01-27", "2026-01-25", "10-K", "2026-02-25"),
            ],
          },
        },
      },
    },
  };
  it("labels the year by its January year end", () => {
    expect([...annualSeries(facts, "revenue", "9").keys()].sort()).toEqual([2025, 2026]);
  });
  it("labels quarters within that fiscal year and derives Q4", () => {
    const q = quarterlySeries(facts, "revenue", "9");
    expect(q.map((x) => x.label)).toEqual(["Q1 FY2026", "Q2 FY2026", "Q3 FY2026", "Q4 FY2026"]);
    expect(q[3].value).toBe(360 * M);
    expect(q[3].derived).toBe(true);
  });
});

describe("news", () => {
  it("drops the same story from several outlets", () => {
    const items = dedupeNews([
      { title: "Acme Analytics raises full-year outlook after record quarter" },
      { title: "Acme Analytics raises full-year outlook after record quarter, shares jump" },
      { title: "Regulator opens review of the sector" },
    ]);
    expect(items).toHaveLength(2);
  });
});

describe("access guard", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });
  const req = (headers: Record<string, string> = {}) =>
    new Request("http://x/api", { headers: { "x-forwarded-for": headers.ip ?? "1.1.1.1", ...headers } });
  function configure() {
    Object.assign(process.env, {
      ACCESS_CODE: "test-only",
      FOOTNOTE_LIVE: "true",
      FOOTNOTE_SINGLE_PROCESS: "true",
      SEC_USER_AGENT: "Local tester test@example.invalid",
      TRUST_PROXY: "true",
    });
    delete process.env.VERCEL;
  }
  it("denies unconfigured live requests and accepts fictional runs", async () => {
    delete process.env.FOOTNOTE_LIVE;
    expect((await checkAccess(req()))?.status).toBe(503);
    expect(await checkAccess(req(), "demo")).toBeNull();
  });
  it("requires an expiring, revocable server session", async () => {
    configure();
    expect((await checkAccess(req({ "x-access-code": "test-only" })))?.status).toBe(401);
    expect(await login("bad")).toBeUndefined();
    const client = req({ cookie: sessionCookie + "=" + (await login("test-only")) });
    expect(await checkAccess(client)).toBeNull();
    await logout(client);
    expect((await checkAccess(client))?.status).toBe(401);
  });
  it("limits reports per trusted client", async () => {
    configure();
    process.env.RATE_LIMIT_PER_HOUR = "2";
    const client = req({ ip: "3.3.3.3", cookie: sessionCookie + "=" + (await login("test-only")) });
    expect(await checkAccess(client)).toBeNull();
    expect(await checkAccess(client)).toBeNull();
    expect((await checkAccess(client))?.status).toBe(429);
  });
});

describe("pipeline on the demo companies", async () => {
  const opts = { sources: fixtureSources, useLlm: false };
  const acme = await runResearch("ACME", () => {}, { ...opts, peerTickers: DEMO_PEERS });

  it("builds a row for each peer and a peer median P/E from the profitable ones", () => {
    expect(acme.peers.map((p) => p.ticker)).toEqual(["ACME", ...DEMO_PEERS]);
    const pes = acme.peers
      .filter((p) => !p.isSubject && p.pe !== undefined)
      .map((p) => p.pe!)
      .sort((a, b) => a - b);
    const med = acme.facts.find((f) => f.key === "ACME.peerMedian.pe")?.value as number;
    expect(pes).toHaveLength(2); // GAMMA loses money, so it has no P/E
    expect(med).toBeCloseTo((pes[0] + pes[1]) / 2, 9);
  });
  it("keeps eight quarters, marking derived fourth quarters", () => {
    expect(acme.quarters).toHaveLength(8);
    expect(acme.quarters.filter((q) => q.derived).map((q) => q.label)).toEqual(["Q4 FY2024", "Q4 FY2025"]);
  });
  for (const t of ["BETA", "GAMMA", "DELTA"]) {
    it(`template note for ${t} passes the fact-check`, async () => {
      const r = await runResearch(t, () => {}, { ...opts, peerTickers: ["ACME"] });
      expect(r.check.issues).toEqual([]);
      expect(r.check.status).toBe("consistent");
    });
  }
  it("says clearly when no company matches", async () => {
    await expect(runResearch("NOPE", () => {}, opts)).rejects.toBeInstanceOf(PipelineError);
  });
  it("still finishes without prices, and warns", async () => {
    const r = await runResearch("ACME", () => {}, {
      ...opts,
      peerTickers: [],
      sources: { ...fixtureSources, loadPrices: async () => undefined },
    });
    expect(r.warnings.join(" ")).toContain("No price data");
    expect(r.facts.some((f) => f.key === "ACME.pe")).toBe(false);
    expect(r.check.status).toBe("consistent");
  });
  it("exports Markdown with numbered footnotes and a CSV ledger", () => {
    const md = toMarkdown(acme);
    expect(md).toMatch(/\[\^1\]: /);
    expect(md).not.toMatch(/\[F\d+\]/);
    const csv = toCsv(acme).trim().split("\n");
    expect(csv[0]).toBe(
      "id,key,label,period,value,unit,source_kind,provider,form,accession,filed,concept,formula,inputs,url,start,end,origin,warnings,series,scenario,generator,selection",
    );
    expect(csv).toHaveLength(acme.facts.length + 1);
  });
});
