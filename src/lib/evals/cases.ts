import { checkNote, extractNumbers, splitSentences } from "../checker";
import { FactStore } from "../facts";
import { annualisedVolatility, maxDrawdown } from "../finance/math";
import { buildFinancials } from "../finance/statements";
import { runResearch } from "../pipeline";
import { annualSeries, quarterlySeries } from "../sec/xbrl";
import type { ResearchNote, ResearchReport } from "../types";
import { acmeFacts, ACME_GOLDEN as G, fixtureSources } from "./fixtures";

export interface EvalCase {
  group: string;
  name: string;
  expected: string;
  actual: string;
  pass: boolean;
}

export interface EvalResults {
  generatedAt: string;
  totals: { cases: number; passed: number };
  groups: { name: string; description: string; cases: number; passed: number }[];
  adversarial: { mutations: number; caught: number; falseAlarms: number; roundingVariants: number };
  cases: EvalCase[];
}

const GROUPS: Record<string, string> = {
  "XBRL extraction":
    "Reading the right figure from SEC XBRL data, including restatements, renamed concepts and quarter-only disclosures.",
  "Ratio maths": "Every ratio the app shows, checked against answers worked out by hand.",
  "Market maths": "Valuation multiples and price statistics, checked against hand-worked answers.",
  "Fact-checker": "The checker must pass a correct note, catch planted errors, and accept honest rounding.",
  "End-to-end": "The whole pipeline on offline data, with no AI key, from ticker to checked note.",
};

const close = (a: number | undefined, b: number, tol = 1e-9) =>
  a !== undefined && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const fmt = (x: unknown) =>
  typeof x === "number"
    ? Math.abs(x) >= 1e5
      ? x.toExponential(4)
      : String(Math.round(x * 1e6) / 1e6)
    : String(x);

/** Changes the first significant digit of a figure so it is clearly wrong but still well formed. */
export function mutateNumber(raw: string): string {
  return raw.replace(/\d/, (d) => String((Number(d) + 3) % 10 || 4));
}

export async function runOfflineEvals(): Promise<EvalResults> {
  const cases: EvalCase[] = [];
  const add = (group: string, name: string, expected: unknown, actual: unknown, pass: boolean) =>
    cases.push({ group, name, expected: fmt(expected), actual: fmt(actual), pass });

  // XBRL extraction
  const facts = acmeFacts();
  const rev = annualSeries(facts, "revenue", "0000000001");
  for (const [y, val] of Object.entries(G.revenue)) {
    add(
      "XBRL extraction",
      `Revenue FY${y}`,
      val,
      rev.get(Number(y))?.value,
      close(rev.get(Number(y))?.value, val),
    );
  }
  add(
    "XBRL extraction",
    "Restated FY2023 revenue uses the later filing",
    "0000000001-25-000010",
    rev.get(2023)?.accession,
    rev.get(2023)?.accession === "0000000001-25-000010",
  );
  add(
    "XBRL extraction",
    "Old concept used for FY2021",
    "us-gaap:SalesRevenueNet",
    rev.get(2021)?.concept,
    rev.get(2021)?.concept === "us-gaap:SalesRevenueNet",
  );
  const assets = annualSeries(facts, "totalAssets", "0000000001");
  const qEnd = [...assets.values()].some((o) => o.end === "2026-09-30");
  add(
    "XBRL extraction",
    "10-Q balance sheet not read as a year end",
    "no FY2026 year end",
    qEnd ? "read 2026-09-30 as a year end" : `${assets.size} year ends, none from the 10-Q`,
    !qEnd && assets.size === 5,
  );
  const q = quarterlySeries(facts, "revenue", "0000000001");
  const q4 = q.find((x) => x.end === "2025-12-31");
  add(
    "XBRL extraction",
    "Q4 FY2025 revenue directly reported",
    G.q4fy2025Revenue,
    q4?.value,
    !q4?.derived && close(q4?.value, G.q4fy2025Revenue),
  );
  add(
    "XBRL extraction",
    "Quarter labels follow the fiscal year",
    "Q3 FY2026",
    q[q.length - 1]?.label,
    q[q.length - 1]?.label === "Q3 FY2026",
  );

  const store = new FactStore();
  const fin = buildFinancials(facts, "ACME", "0000000001", store);
  const last = fin.annual[fin.annual.length - 1];
  add(
    "XBRL extraction",
    "Gross profit derived when not tagged",
    G.grossProfit2025,
    last.grossProfit,
    close(last.grossProfit, G.grossProfit2025),
  );
  add(
    "XBRL extraction",
    "Liabilities derived from liabilities and equity",
    G.totalLiabilities2025,
    last.totalLiabilities,
    close(last.totalLiabilities, G.totalLiabilities2025),
  );
  add(
    "XBRL extraction",
    "Trailing twelve months revenue",
    G.ttmRevenue,
    fin.ttm.revenue?.value,
    close(fin.ttm.revenue?.value as number, G.ttmRevenue),
  );
  add(
    "XBRL extraction",
    "Trailing twelve months net income",
    G.ttmNetIncome,
    fin.ttm.netIncome?.value,
    close(fin.ttm.netIncome?.value as number, G.ttmNetIncome),
  );
  add(
    "XBRL extraction",
    "Five full years of statements",
    "5 years with net income and equity",
    `${fin.annual.filter((a) => a.netIncome !== undefined && a.equity !== undefined).length} years`,
    fin.annual.filter((a) => a.netIncome !== undefined && a.equity !== undefined).length === 5,
  );
  add(
    "XBRL extraction",
    "Latest shares outstanding from the cover page",
    G.sharesOutstanding,
    fin.sharesOutstanding?.value,
    fin.sharesOutstanding?.value === G.sharesOutstanding,
  );

  // Ratio maths
  const r = fin.ratios;
  const ratioChecks: [string, keyof typeof r, number][] = [
    ["Revenue growth", "revenueGrowth", G.revenueGrowth],
    ["Revenue CAGR, 4 years", "revenueCagr", G.revenueCagr4y],
    ["Gross margin", "grossMargin", G.grossMargin],
    ["Operating margin", "operatingMargin", G.operatingMargin],
    ["Net margin", "netMargin", G.netMargin],
    ["Free cash flow margin", "fcfMargin", G.fcfMargin],
    ["Return on average equity", "roe", G.roe],
    ["Return on average assets", "roa", G.roa],
    ["Current ratio", "currentRatio", G.currentRatio],
    ["Long-term debt to equity", "debtToEquity", G.debtToEquity],
    ["Liabilities to assets", "liabilitiesToAssets", G.liabilitiesToAssets],
    ["Diluted EPS growth", "epsGrowth", G.epsGrowth],
    ["R&D intensity", "rdIntensity", G.rdIntensity],
  ];
  for (const [name, key, want] of ratioChecks)
    add("Ratio maths", name, want, r[key]?.value, close(r[key]?.value as number, want));
  const cagrInputs = r.revenueCagr?.source.inputs ?? [];
  add(
    "Ratio maths",
    "Computed facts link back to their inputs",
    "2 inputs",
    `${cagrInputs.length} inputs`,
    cagrInputs.length === 2,
  );

  // Market maths and the end-to-end run
  const events: string[] = [];
  const report = await runResearch(
    "ACME",
    (e) => events.push(e.type === "agent" ? `${e.agent}:${e.status}` : e.type),
    {
      sources: fixtureSources,
      useLlm: false,
      peerTickers: ["BETA"],
    },
  );
  const byKey = (k: string) => report.facts.find((f) => f.key === k)?.value as number | undefined;
  add(
    "Market maths",
    "Market capitalisation",
    G.marketCap,
    byKey("ACME.marketCap"),
    close(byKey("ACME.marketCap"), G.marketCap),
  );
  add("Market maths", "Price to earnings (TTM)", G.pe, byKey("ACME.pe"), close(byKey("ACME.pe"), G.pe));
  add("Market maths", "Price to sales (TTM)", G.ps, byKey("ACME.ps"), close(byKey("ACME.ps"), G.ps));
  add(
    "Market maths",
    "Free cash flow yield",
    G.fcfYield,
    byKey("ACME.fcfYield"),
    close(byKey("ACME.fcfYield"), G.fcfYield),
  );
  const vol = annualisedVolatility([
    { date: "a", close: 100 },
    { date: "b", close: 110 },
    { date: "c", close: 99 },
  ]);
  add(
    "Market maths",
    "Annualised volatility of a known series",
    2.252522969955067,
    vol,
    close(vol, 2.252522969955067, 1e-12),
  );
  const mdd = maxDrawdown([100, 120, 90, 130, 104].map((c, i) => ({ date: String(i), close: c })));
  add("Market maths", "Maximum drawdown of a known series", -0.25, mdd, close(mdd, -0.25));

  // End-to-end
  const done = ["resolver", "filings", "market", "news", "financials", "peers", "writer", "checker"].every((a) =>
    events.includes(`${a}:done`),
  );
  add(
    "End-to-end",
    "Every agent finished",
    "8 of 8",
    `${events.filter((e) => e.endsWith(":done")).length} of 8`,
    done,
  );
  add(
    "End-to-end",
    "Peer row built for BETA",
    "BETA",
    report.peers
      .filter((p) => !p.isSubject)
      .map((p) => p.ticker)
      .join(", "),
    report.peers.some((p) => p.ticker === "BETA"),
  );
  add(
    "End-to-end",
    "Template note passes its own fact-check",
    "consistent",
    report.check.status,
    report.check.status === "consistent" && report.check.issues.length === 0,
  );
  const allSourced = report.facts.every((f) =>
    f.source.kind === "computed"
      ? (f.source.inputs?.length ?? 0) > 0
      : f.source.provider === "Fictional sample" || Boolean(f.source.url),
  );
  add(
    "End-to-end",
    "Every fact has a labelled origin or formula",
    "all",
    allSourced ? "all" : "some missing",
    allSourced,
  );

  for (const t of ["BETA", "GAMMA", "DELTA"]) {
    const r = await runResearch(t, () => {}, { sources: fixtureSources, useLlm: false, peerTickers: ["ACME"] });
    add(
      "End-to-end",
      `Template note for ${t} passes its fact-check`,
      "consistent",
      r.check.status,
      r.check.status === "consistent" && r.check.issues.length === 0,
    );
  }

  // Fact-checker: adversarial mutations on the correct note
  const adv = adversarial(report);
  add(
    "Fact-checker",
    "Correct note has no issues",
    "0 issues",
    `${report.check.issues.length} issues`,
    report.check.issues.length === 0,
  );
  add(
    "Fact-checker",
    "Planted wrong figures are caught",
    `${adv.mutations} of ${adv.mutations}`,
    `${adv.caught} of ${adv.mutations}`,
    adv.caught === adv.mutations && adv.mutations > 0,
  );
  add(
    "Fact-checker",
    "Honest rounding is not flagged",
    "0 false alarms",
    `${adv.falseAlarms} false alarms in ${adv.roundingVariants} variants`,
    adv.falseAlarms === 0,
  );
  const fake = checkNote(withText(report.note, "Revenue reached $1.50B [F999]."), checkCtx(report));
  const ppFact = report.facts.find((f) => f.key === "ACME.ratio.operatingMarginChange.FY2025")!;
  const pp = checkNote(
    withText(report.note, `Operating margin rose 2.5 percentage points [${ppFact.id}].`),
    checkCtx(report),
  );
  add(
    "Fact-checker",
    "Margin change in percentage points",
    "accepted",
    pp.issues.length ? pp.issues[0].message : "accepted",
    pp.issues.length === 0 && pp.numbersVerified === 1,
  );
  add(
    "Fact-checker",
    "Citation to a source that does not exist",
    "flagged",
    fake.issues.some((i) => i.message.includes("F999")) ? "flagged" : "missed",
    fake.issues.some((i) => i.message.includes("F999")),
  );
  const uncited = checkNote(withText(report.note, "Revenue reached $1.50B."), checkCtx(report));
  add(
    "Fact-checker",
    "Figure with no citation",
    "flagged",
    uncited.issues.some((i) => i.message.includes("no citation")) ? "flagged" : "missed",
    uncited.issues.some((i) => i.message.includes("no citation")),
  );
  const revFact = report.facts.find((f) => f.key === "ACME.revenue.FY2025")!;
  const niFact = report.facts.find((f) => f.key === "ACME.netIncome.FY2025")!;
  const wrongCite = checkNote(withText(report.note, `Net income was $360.0M [${revFact.id}].`), checkCtx(report));
  add(
    "Fact-checker",
    "Right figure, wrong citation",
    `warns and points to ${niFact.id}`,
    wrongCite.issues.map((i) => i.message).join(" | ") || "missed",
    wrongCite.issues.some((i) => i.message.includes(niFact.id)),
  );

  const growth = report.facts.find((f) => f.key === "ACME.ratio.revenueGrowth.FY2025")!;
  const quality = report.quality!.scoreFactId!;
  const id = revFact.id;
  // Hand-authored independently of the parser.
  const challenge: Record<string, string> = {
    "Negative revenue": `Revenue was -$1.50B in FY2025 [${id}].`,
    "Reversed growth": `Revenue growth was -25.0% [${growth.id}].`,
    "Wrong year": `Revenue was $1.50B in FY2021 [${id}].`,
    "Wrong metric": `Net income was $1.50B in FY2025 [${id}].`,
    "Wrong issuer": `Beta had revenue of $1.50B in FY2025 [${id}].`,
    "Wrong direction": `Revenue fell by 25.0% [${growth.id}].`,
    "Wrong unit": `Earnings per share were $1.50B [${id}].`,
    "Impossible count": `The company passed 99 of 9 tests [${quality}].`,
    "Unsupported assertion": `The company has no debt [${id}].`,
    "Unsupported interpretation": "The firm has no competition [S1].",
  };
  for (const [name, summary] of Object.entries(challenge)) {
    const r = checkNote({ ...report.note, summary, sections: [] }, report);
    const expected = name.startsWith("Unsupported") ? "unassessed" : "review";
    add("Fact-checker", name, expected, r.status, r.status === expected);
  }
  for (const target of ["headline", "title"]) {
    const note = structuredClone(report.note);
    if (target === "headline") note.headline = "Revenue was $99.99B [F99999]";
    else note.sections[0].title = "Revenue was $99.99B [F99999]";
    const r = checkNote(note, report);
    add(
      "Fact-checker",
      "False " + target,
      "review",
      r.status,
      r.status === "review" && r.issues.some((i) => i.sectionId === target),
    );
  }
  const groups = Object.entries(GROUPS).map(([name, description]) => {
    const g = cases.filter((c) => c.group === name);
    return { name, description, cases: g.length, passed: g.filter((c) => c.pass).length };
  });
  return {
    generatedAt: new Date().toISOString(),
    totals: { cases: cases.length, passed: cases.filter((c) => c.pass).length },
    groups,
    adversarial: adv,
    cases,
  };
}

const checkCtx = (r: ResearchReport) => ({
  facts: r.facts,
  news: r.news,
  filings: r.filings,
});

function withText(note: ResearchNote, text: string): ResearchNote {
  return { ...note, summary: "Test.", sections: [{ id: "t", title: "t", paragraphs: [{ text }] }] };
}

/** Mutates every figure in the note one at a time and counts how many the checker catches. */
function adversarial(report: ResearchReport) {
  const ctx = checkCtx(report);
  let mutations = 0;
  let caught = 0;
  let falseAlarms = 0;
  let roundingVariants = 0;
  for (const section of [{ paragraphs: [{ text: report.note.summary }] }, ...report.note.sections]) {
    for (const para of section.paragraphs) {
      for (const sentence of splitSentences(para.text)) {
        for (const n of extractNumbers(sentence.split(" was ").at(-1)!)) {
          // 1. A wrong figure must be flagged.
          const wrong = sentence.replace(" was " + n.raw, " was " + mutateNumber(n.raw));
          if (wrong !== sentence) {
            mutations++;
            if (checkNote(withText(report.note, wrong), ctx).issues.length) caught++;
          }
          // 2. Dropping one trailing decimal (rounding) must not be flagged.
          const m = n.raw.match(/^(.*\d\.\d)(\d)(\D*)$/);
          if (m && Number(m[2]) < 5) {
            roundingVariants++;
            const rounded = sentence.replace(n.raw, `${m[1]}${m[3]}`);
            if (checkNote(withText(report.note, rounded), ctx).issues.length) falseAlarms++;
          }
        }
      }
    }
  }
  return { mutations, caught, falseAlarms, roundingVariants };
}
