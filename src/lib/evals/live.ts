import { loadCompanyFacts, loadTickers, type CompanyFactsFile } from "../sec/edgar";
import { annualSeries, CONCEPTS, quarterlySeries, daysBetween } from "../sec/xbrl";

// Live accounting checks on real SEC data. These need no "right answers"
// written by us: they test whether the figures the app extracts agree with
// each other the way accounting says they must.

export const LIVE_PANEL = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "JPM", "XOM", "JNJ", "WMT", "KO", "COST"];

export interface LiveCheck {
  ticker: string;
  check: string;
  status: "pass" | "fail" | "n/a";
  detail: string;
}

export interface LiveResults {
  generatedAt: string;
  checks: LiveCheck[];
  summary: { check: string; pass: number; fail: number; na: number }[];
}

const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

export function identityChecks(ticker: string, facts: CompanyFactsFile, cik: string): LiveCheck[] {
  const out: LiveCheck[] = [];
  const get = (item: keyof typeof CONCEPTS) => annualSeries(facts, item, cik);
  const assets = get("totalAssets");
  const le = get("liabilitiesAndEquity");
  const rev = get("revenue");
  const cogs = get("costOfRevenue");
  const gp = get("grossProfit");
  const ni = get("netIncome");
  const eps = get("epsDiluted");
  const sh = get("dilutedShares");
  const latest = Math.max(...[...rev.keys(), ...ni.keys()]);
  const fy = `FY${latest}`;

  const a = assets.get(latest);
  const l = le.get(latest);
  out.push(
    a && l
      ? { ticker, check: "Assets = liabilities + equity", status: Math.abs(a.value - l.value) / a.value < 0.001 ? "pass" : "fail", detail: `${fy}: gap ${pct(Math.abs(a.value - l.value) / a.value)}` }
      : { ticker, check: "Assets = liabilities + equity", status: "n/a", detail: "not both tagged" },
  );

  const r = rev.get(latest);
  const c = cogs.get(latest);
  const g = gp.get(latest);
  out.push(
    r && c && g
      ? { ticker, check: "Gross profit = revenue - cost of revenue", status: Math.abs(g.value - (r.value - c.value)) / r.value < 0.005 ? "pass" : "fail", detail: `${fy}: gap ${pct(Math.abs(g.value - (r.value - c.value)) / r.value)}` }
      : { ticker, check: "Gross profit = revenue - cost of revenue", status: "n/a", detail: "not all three tagged" },
  );

  const n = ni.get(latest);
  const e = eps.get(latest);
  const s = sh.get(latest);
  out.push(
    n && e && s && s.value > 0
      ? { ticker, check: "Net income / diluted shares ≈ diluted EPS", status: Math.abs(n.value / s.value - e.value) / Math.abs(e.value) < 0.03 ? "pass" : "fail", detail: `${fy}: ${(n.value / s.value).toFixed(2)} vs ${e.value.toFixed(2)}` }
      : { ticker, check: "Net income / diluted shares ≈ diluted EPS", status: "n/a", detail: "missing inputs" },
  );

  // Q1 + Q2 + Q3 should equal the nine-month year-to-date figure, which is reported separately.
  const qs = quarterlySeries(facts, "revenue", cik).filter((q) => !q.derived);
  const nine = (facts.facts["us-gaap"]?.RevenueFromContractWithCustomerExcludingAssessedTax ?? facts.facts["us-gaap"]?.Revenues)?.units?.USD?.filter(
    (p) => p.start && daysBetween(p.start, p.end) >= 260 && daysBetween(p.start, p.end) <= 285,
  );
  const lastNine = nine?.sort((x, y) => x.end.localeCompare(y.end)).pop();
  if (lastNine) {
    const three = qs.filter((q) => q.start! >= lastNine.start! && q.end <= lastNine.end);
    if (three.length === 3) {
      const sum = three.reduce((t, q) => t + q.value, 0);
      out.push({ ticker, check: "Q1 + Q2 + Q3 revenue = nine-month total", status: Math.abs(sum - lastNine.val) / lastNine.val < 0.005 ? "pass" : "fail", detail: `to ${lastNine.end}: gap ${pct(Math.abs(sum - lastNine.val) / lastNine.val)}` });
    } else out.push({ ticker, check: "Q1 + Q2 + Q3 revenue = nine-month total", status: "n/a", detail: `${three.length} quarters found` });
  } else out.push({ ticker, check: "Q1 + Q2 + Q3 revenue = nine-month total", status: "n/a", detail: "no nine-month figure" });

  return out;
}

export async function runLiveChecks(panel = LIVE_PANEL): Promise<LiveResults> {
  const entries = await loadTickers();
  const checks: LiveCheck[] = [];
  for (const t of panel) {
    const e = entries.find((x) => x.ticker === t);
    if (!e) continue;
    try {
      const facts = await loadCompanyFacts(e.cik);
      checks.push(...identityChecks(t, facts, e.cik));
    } catch (err) {
      checks.push({ ticker: t, check: "Load SEC data", status: "fail", detail: (err as Error).message });
    }
    await new Promise((r) => setTimeout(r, 150)); // Stay well under the SEC's 10 requests a second.
  }
  const names = [...new Set(checks.map((c) => c.check))];
  return {
    generatedAt: new Date().toISOString(),
    checks,
    summary: names.map((check) => ({
      check,
      pass: checks.filter((c) => c.check === check && c.status === "pass").length,
      fail: checks.filter((c) => c.check === check && c.status === "fail").length,
      na: checks.filter((c) => c.check === check && c.status === "n/a").length,
    })),
  };
}
