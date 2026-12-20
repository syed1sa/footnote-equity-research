import { loadCompanyFacts, loadTickers, type CompanyFactsFile } from "../sec/edgar";
import {
  annualSeries,
  CONCEPTS,
  quarterlySeries,
  daysBetween,
  interimEnd,
  quarterAt,
  issuerCalendar,
} from "../sec/xbrl";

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
  summary: {
    check: string;
    pass: number;
    fail: number;
    na: number;
    untested: number;
  }[];
}

const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

export function identityChecks(ticker: string, facts: CompanyFactsFile, cik: string): LiveCheck[] {
  const out: LiveCheck[] = [];
  const end = interimEnd(facts);
  const calendar = issuerCalendar(facts);
  const series = (item: keyof typeof CONCEPTS) => annualSeries(facts, item, cik, [], calendar);
  const latest = Math.max(
    ...["revenue", "netIncome", "totalAssets"].flatMap((item) => [
      ...series(item as keyof typeof CONCEPTS).keys(),
    ]),
  );
  const get = (item: keyof typeof CONCEPTS) =>
    end ? quarterAt(facts, cik, item, end) : series(item).get(latest);
  const fy = end ? `Quarter ended ${end}` : `FY${latest}`;
  const a = get("totalAssets"),
    r = get("revenue"),
    income = get("netIncome");
  if (end)
    out.push({
      ticker,
      check: "Annual filing coverage",
      status: "n/a",
      detail: `No annual filing under this CIK. Only the quarter ended ${end} was checked.`,
    });
  if (!a || !income || !r || a.end !== r.end || r.end !== income.end || r.start !== income.start)
    out.push({
      ticker,
      check: "Required statement coverage",
      status: "untested",
      detail: "No matching assets, income or revenue mapping for " + fy,
    });
  const l = get("liabilitiesAndEquity");
  out.push(
    a && l && a.end === l.end
      ? {
          ticker,
          check: "Assets = liabilities + equity",
          status: Math.abs(a.value - l.value) / a.value < 0.001 ? "pass" : "fail",
          detail: `${fy}: gap ${pct(Math.abs(a.value - l.value) / a.value)}`,
        }
      : {
          ticker,
          check: "Assets = liabilities + equity",
          status: "n/a",
          detail: "not both tagged",
        },
  );

  const liability = get("totalLiabilities"),
    equity = get("consolidatedEquity") ?? get("equity");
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
  } else
    out.push({
      ticker,
      check,
      status: "n/a",
      detail: "Components not independently tagged",
    });
  const c = get("costOfRevenue");
  const g = get("grossProfit");
  out.push(
    r &&
      !r.includesOtherIncome &&
      c &&
      g &&
      r.end === c.end &&
      r.end === g.end &&
      r.start === c.start &&
      r.start === g.start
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
          detail: r?.includesOtherIncome
            ? "Total revenue includes income beyond sales"
            : "not all three tagged",
        },
  );

  const n = get("dilutedIncome") ?? income;
  const e = get("epsDiluted");
  const s = get("dilutedShares");
  out.push(
    n &&
      e &&
      s &&
      s.value > 0 &&
      e.start === s.start &&
      s.start === n.start &&
      n.end === e.end &&
      e.end === s.end
      ? {
          ticker,
          check: "Net income / diluted shares ≈ diluted EPS",
          status: Math.abs(n.value / s.value - e.value) / Math.abs(e.value) < 0.03 ? "pass" : "fail",
          detail: `${fy}: ${(n.value / s.value).toFixed(2)} vs ${e.value.toFixed(2)}`,
        }
      : {
          ticker,
          check: "Net income / diluted shares ≈ diluted EPS",
          status: "n/a",
          detail: "missing inputs",
        },
  );

  // Q1 + Q2 + Q3 should equal the nine-month year-to-date figure, which is reported separately.
  const qs = quarterlySeries(facts, "revenue", cik).filter((q) => !q.derived);
  // Compare discrete quarters to the same revenue concept in the YTD filing.
  const nine = CONCEPTS.revenue.flatMap((concept) => {
    const [taxonomy, tag] = concept.split(":");
    return (facts.facts[taxonomy]?.[tag]?.units.USD ?? [])
      .filter(
        (p) =>
          p.start &&
          daysBetween(p.start, p.end) >= 260 &&
          daysBetween(p.start, p.end) <= 285 &&
          /^10-[QK](\/A)?$/.test(p.form),
      )
      .map((p) => ({ ...p, concept }));
  });
  const lastNine = nine
    .sort(
      (x, y) =>
        x.end.localeCompare(y.end) ||
        x.filed.localeCompare(y.filed) ||
        Number(qs.some((q) => q.end === x.end && q.concept === x.concept)) -
          Number(qs.some((q) => q.end === y.end && q.concept === y.concept)),
    )
    .pop();
  // A historical sequence can still add up long after the issuer stopped
  // disclosing that metric. Only count recent periods as live coverage.
  if (lastNine && (!a || daysBetween(lastNine.end, a.end) <= 105)) {
    const three = qs.filter((q) => q.start! >= lastNine.start! && q.end <= lastNine.end);
    if (
      three.length === 3 &&
      three.every((q) => q.concept === lastNine.concept) &&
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
        detail: `${three.length} quarters found, no comparable sequence`,
      });
  } else
    out.push({
      ticker,
      check: "Q1 + Q2 + Q3 revenue = nine-month total",
      status: "n/a",
      detail: lastNine ? "No recent nine-month figure. Last filed period ended " + lastNine.end : "no nine-month figure",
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
      checks.push({
        ticker,
        check: "Coverage",
        status: "untested",
        detail: "SEC ticker unavailable",
      });
      continue;
    }
    try {
      const file = await sources.loadCompanyFacts(e.cik);
      if (+file.cik !== +e.cik) throw Error("Issuer mismatch");
      const rows = identityChecks(ticker, file, e.cik);
      checks.push(...rows);
      if (!rows.some((r) => r.status !== "n/a"))
        checks.push({
          ticker,
          check: "Coverage",
          status: "untested",
          detail: "No applicable tests",
        });
    } catch {
      checks.push({
        ticker,
        check: "Coverage",
        status: "untested",
        detail: "Could not retrieve statements",
      });
    }
  }
  const names = [...new Set(checks.map((c) => c.check))];
  const tested = new Set(
    checks.filter((c) => c.status === "pass" || c.status === "fail").map((c) => c.ticker),
  ).size;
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
      return {
        check,
        pass: count("pass"),
        fail: count("fail"),
        na: count("n/a"),
        untested: count("untested"),
      };
    }),
  };
}
