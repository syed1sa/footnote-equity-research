import { loadCompanyFacts, loadTickers, type CompanyFactsFile } from "../sec/edgar";
import { annualSeries, CONCEPTS, quarterlySeries, daysBetween } from "../sec/xbrl";

// Live accounting checks on real SEC data. These need no "right answers"
// written by us: they test whether the figures the app extracts agree with
// each other the way accounting says they must.

export const LIVE_PANEL = [
  "AAPL",
  "MSFT",
  "NVDA",
  "AMZN",
  "GOOGL",
  "META",
  "JPM",
  "XOM",
  "JNJ",
  "WMT",
  "KO",
  "COST",
];

export interface LiveCheck {
  ticker: string;
  check: string;
  status: "pass" | "fail" | "n/a" | "untested";
  detail: string;
}

export interface LiveResults {
  generatedAt: string;
  requested: string[];
  tested: number;
  complete: boolean;
  checks: LiveCheck[];
  summary: { check: string; pass: number; fail: number; na: number; untested: number }[];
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
  const latest = Math.max(...[...rev.keys(), ...ni.keys(), ...assets.keys()]);
  const fy = `FY${latest}`;

  const a = assets.get(latest);
  // The panel includes a bank whose interest-based revenue is outside the sales mapping.
  const requireSales = ticker !== "JPM";
  if (!a || !ni.get(latest) || (!rev.get(latest) && requireSales))
    out.push({
      ticker,
      check: "Required statement coverage",
      status: "untested",
      detail: "No matching annual assets, income or revenue mapping",
    });
  const l = le.get(latest);
  out.push(
    a && l && a.end === l.end
      ? {
          ticker,
          check: "Assets = liabilities + equity",
          status: Math.abs(a.value - l.value) / a.value < 0.001 ? "pass" : "fail",
          detail: `${fy}: gap ${pct(Math.abs(a.value - l.value) / a.value)}`,
        }
      : { ticker, check: "Assets = liabilities + equity", status: "n/a", detail: "not both tagged" },
  );

  const liability = get("totalLiabilities").get(latest),
    equity = get("equity").get(latest);
  const check = "Separate liabilities and equity reconcile";
  if (a && liability && equity) {
    const gap = Math.abs(a.value - liability.value - equity.value);
    out.push({
      ticker,
      check,
      status:
        a.end === liability.end && a.end === equity.end && gap <= Math.abs(a.value) * 0.001 ? "pass" : "fail",
      detail: fy + " difference " + gap,
    });
  } else out.push({ ticker, check, status: "n/a", detail: "Components not independently tagged" });
  const r = rev.get(latest);
  const c = cogs.get(latest);
  const g = gp.get(latest);
  out.push(
    r && c && g && r.end === c.end && r.end === g.end && r.start === c.start && r.start === g.start
      ? {
          ticker,
          check: "Gross profit = revenue - cost of revenue",
          status: Math.abs(g.value - (r.value - c.value)) / r.value < 0.005 ? "pass" : "fail",
          detail: `${fy}: gap ${pct(Math.abs(g.value - (r.value - c.value)) / r.value)}`,
        }
      : {
          ticker,
          check: "Gross profit = revenue - cost of revenue",
          status: "n/a",
          detail: "not all three tagged",
        },
  );

  const n = ni.get(latest);
  const e = eps.get(latest);
  const s = sh.get(latest);
  out.push(
    n && e && s && s.value > 0 && e.start === s.start && s.start === n.start && n.end === e.end && e.end === s.end
      ? {
          ticker,
          check: "Net income / diluted shares ≈ diluted EPS",
          status: Math.abs(n.value / s.value - e.value) / Math.abs(e.value) < 0.03 ? "pass" : "fail",
          detail: `${fy}: ${(n.value / s.value).toFixed(2)} vs ${e.value.toFixed(2)}`,
        }
      : { ticker, check: "Net income / diluted shares ≈ diluted EPS", status: "n/a", detail: "missing inputs" },
  );

  // Q1 + Q2 + Q3 should equal the nine-month year-to-date figure, which is reported separately.
  const qs = quarterlySeries(facts, "revenue", cik).filter((q) => !q.derived);
  const nine = (
    facts.facts["us-gaap"]?.RevenueFromContractWithCustomerExcludingAssessedTax ?? facts.facts["us-gaap"]?.Revenues
  )?.units?.USD?.filter(
    (p) => p.start && daysBetween(p.start, p.end) >= 260 && daysBetween(p.start, p.end) <= 285,
  );
  const lastNine = nine?.sort((x, y) => x.end.localeCompare(y.end)).pop();
  if (lastNine) {
    const three = qs.filter((q) => q.start! >= lastNine.start! && q.end <= lastNine.end);
    if (
      three.length === 3 &&
      three[0].start === lastNine.start &&
      three[2].end === lastNine.end &&
      three.slice(1).every((q, i) => daysBetween(three[i].end, q.start!) === 1)
    ) {
      const sum = three.reduce((t, q) => t + q.value, 0);
      out.push({
        ticker,
        check: "Q1 + Q2 + Q3 revenue = nine-month total",
        status: Math.abs(sum - lastNine.val) / lastNine.val < 0.005 ? "pass" : "fail",
        detail: `to ${lastNine.end}: gap ${pct(Math.abs(sum - lastNine.val) / lastNine.val)}`,
      });
    } else
      out.push({
        ticker,
        check: "Q1 + Q2 + Q3 revenue = nine-month total",
        status: "n/a",
        detail: `${three.length} quarters found`,
      });
  } else
    out.push({
      ticker,
      check: "Q1 + Q2 + Q3 revenue = nine-month total",
      status: "n/a",
      detail: "no nine-month figure",
    });

  return out;
}

export async function runLiveChecks(
  panel = LIVE_PANEL,
  sources = { loadTickers, loadCompanyFacts },
): Promise<LiveResults> {
  const entries = await sources.loadTickers().catch(() => []);
  const checks: LiveCheck[] = [];
  for (const ticker of panel) {
    const e = entries.find((x) => x.ticker === ticker);
    if (!e) {
      checks.push({ ticker, check: "Coverage", status: "untested", detail: "SEC ticker unavailable" });
      continue;
    }
    try {
      const file = await sources.loadCompanyFacts(e.cik);
      if (+file.cik !== +e.cik) throw Error("Issuer mismatch");
      const rows = identityChecks(ticker, file, e.cik);
      checks.push(...rows);
      if (!rows.some((r) => r.status !== "n/a"))
        checks.push({ ticker, check: "Coverage", status: "untested", detail: "No applicable tests" });
    } catch {
      checks.push({ ticker, check: "Coverage", status: "untested", detail: "Could not retrieve statements" });
    }
  }
  const names = [...new Set(checks.map((c) => c.check))];
  const tested = new Set(checks.filter((c) => c.status === "pass" || c.status === "fail").map((c) => c.ticker))
    .size;
  return {
    generatedAt: new Date().toISOString(),
    requested: panel,
    tested,
    complete:
      panel.length > 0 &&
      tested === panel.length &&
      !checks.some((c) => c.status === "fail" || c.status === "untested"),
    checks,
    summary: names.map((check) => {
      const count = (status: LiveCheck["status"]) =>
        checks.filter((c) => c.check === check && c.status === status).length;
      return { check, pass: count("pass"), fail: count("fail"), na: count("n/a"), untested: count("untested") };
    }),
  };
}
