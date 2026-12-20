import { withPredecessor } from "../sec/supplement";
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

// When a statement does not publish a subtotal, independently reconcile
// the components that it does disclose. Never test a number against itself.
function components(
  facts: CompanyFactsFile,
  anchor: { end: string; start?: string; accession: string },
  names: string[],
) {
  const result: number[] = [];
  for (const name of names) {
    const rows = facts.facts["us-gaap"]?.[name]?.units.USD?.filter(
      (p) => p.accn === anchor.accession && p.start === anchor.start && p.end === anchor.end,
    );
    if (!rows?.length || rows.some((p) => !Number.isFinite(p.val) || p.val !== rows[0].val)) return;
    result.push(rows[0].val);
  }
  return result;
}
const liabilityGroups: Record<number, string[]> = {
  1018724: [
    "LiabilitiesCurrent",
    "LongTermDebtNoncurrent",
    "OperatingLeaseLiabilityNoncurrent",
    "FinanceLeaseLiabilityNoncurrent",
    "OtherLiabilitiesNoncurrent",
  ],
  104169: [
    "LiabilitiesCurrent",
    "LongTermDebtNoncurrent",
    "OperatingLeaseLiabilityNoncurrent",
    "FinanceLeaseLiabilityNoncurrent",
    "DeferredIncomeTaxesAndOtherLiabilitiesNoncurrent",
    "RedeemableNoncontrollingInterestEquityCarryingAmount",
  ],
  21344: [
    "LiabilitiesCurrent",
    "LongTermDebtAndCapitalLeaseObligations",
    "OtherLiabilitiesNoncurrent",
    "DeferredIncomeTaxLiabilitiesNet",
  ],
};
function operatingCheck(
  facts: CompanyFactsFile,
  r: { value: number; end: string; start?: string; accession: string },
  ticker: string,
): LiveCheck | undefined {
  const definitions: [string, string[]][] = [
    ["Revenue less costs and expenses = operating income", ["CostsAndExpenses", "OperatingIncomeLoss"]],
    [
      "Revenue less sales costs and SG&A = operating income",
      ["CostOfRevenue", "SellingGeneralAndAdministrativeExpense", "OperatingIncomeLoss"],
    ],
    [
      "Revenue less merchandise costs and SG&A = operating income",
      ["CostOfGoodsAndServicesSold", "SellingGeneralAndAdministrativeExpense", "OperatingIncomeLoss"],
    ],
    ["Bank revenue = net interest + noninterest income", ["InterestIncomeExpenseNet", "NoninterestIncome"]],
    [
      "Revenue less costs and expenses = pretax income",
      [
        "CostsAndExpenses",
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
      ],
    ],
  ];
  for (const [check, tags] of definitions) {
    const values = components(facts, r, tags);
    if (!values) continue;
    const gap = Math.abs(r.value - values.reduce((a, b) => a + b, 0));
    return {
      ticker,
      check,
      status: gap <= 0.001 * Math.abs(r.value) ? "pass" : "fail",
      detail: "Independent income statement check to " + r.end + " · difference " + gap + " USD",
    };
  }
}
function interestYtd(facts: CompanyFactsFile, ticker: string, lastAnnualEnd: string) {
  const rows = facts.facts["us-gaap"]?.InterestIncomeExpenseNet?.units.USD ?? [];
  const flows = rows
    .flatMap((p) => {
      if (!p.start || !/^10-Q(\/A)?$/.test(p.form)) return [];
      const values = components(facts, { start: p.start, end: p.end, accession: p.accn }, [
        "InterestIncomeExpenseNet",
        "NoninterestIncome",
      ]);
      if (!values) return [];
      return [{ ...p, start: p.start, days: daysBetween(p.start, p.end), revenue: values[0] + values[1] }];
    })
    .sort((x, y) => y.filed.localeCompare(x.filed));
  const nine = flows.find((p) => p.days >= 260 && p.days <= 285);
  if (!nine || daysBetween(nine.end, lastAnnualEnd) > 105) return;
  const quarters = new Map<string, typeof nine>();
  for (const q of flows)
    if (q.days >= 80 && q.days <= 100 && q.start >= nine.start && q.end <= nine.end && !quarters.has(q.end))
      quarters.set(q.end, q);
  const parts = [...quarters.values()].sort((a, b) => a.end.localeCompare(b.end));
  if (
    parts.length !== 3 ||
    parts[0].start !== nine.start ||
    parts[2].end !== nine.end ||
    parts.slice(1).some((q, i) => daysBetween(parts[i].end, q.start) !== 1)
  )
    return;
  const gap = Math.abs(nine.revenue - parts.reduce((sum, p) => sum + p.revenue, 0));
  return {
    ticker,
    check: "Q1 + Q2 + Q3 bank revenue = nine-month total",
    status: gap <= Math.abs(nine.revenue) * 0.005 ? "pass" : "fail",
    detail: "Net interest plus noninterest income to " + nine.end + " · difference " + gap + " USD",
  } as LiveCheck;
}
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
  const componentsDue =
    !liability && a && liabilityGroups[+cik] ? components(facts, a, liabilityGroups[+cik]) : undefined;
  if (a && equity && componentsDue && a.end === equity.end && a.accession === equity.accession) {
    const gap = Math.abs(a.value - equity.value - componentsDue.reduce((x, y) => x + y, 0));
    out.push({
      ticker,
      check,
      status: gap <= Math.abs(a.value) * 0.001 ? "pass" : "fail",
      detail:
        fy +
        " · summed disclosed claims including any separately reported temporary equity. Difference " +
        gap +
        " USD",
    });
  } else if (a && liability && equity) {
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

  if (r && out.at(-1)?.status === "n/a") {
    const alternate = operatingCheck(facts, r, ticker);
    if (alternate) out.push(alternate);
  }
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

  if (!s && income && income.start) {
    const basic = (tag: string, unit: string) => {
      const rows = facts.facts["us-gaap"]?.[tag]?.units[unit]?.filter(
        (p) => p.start === income.start && p.end === income.end && p.accn === income.accession,
      );
      if (rows?.length && rows.every((p) => p.val === rows[0].val)) return rows[0].val;
    };
    const count = basic("WeightedAverageNumberOfSharesOutstandingBasic", "shares");
    const amount = basic("EarningsPerShareBasic", "USD/shares");
    if (count && count > 0 && amount !== undefined) {
      out.push({
        ticker,
        check: "Net income / basic shares ≈ basic EPS",
        status:
          Math.abs(income.value / count - amount) <= Math.max(0.01, Math.abs(amount) * 0.03)
            ? "pass"
            : "fail",
        detail: fy + " · basic share count only",
      });
    }
  }
  // Q1 + Q2 + Q3 should equal the nine-month year-to-date figure, which is reported separately.
  const qs = quarterlySeries(facts, "revenue", cik).filter((q) => !q.derived);
  // Compare discrete quarters to the same revenue concept in the YTD filing.
  const nine = CONCEPTS.revenue.flatMap((concept) => {
    const [taxonomy, tag] = concept.split(":");
    return (facts.facts[taxonomy]?.[tag]?.units.USD ?? [])
      .filter(
        (p) =>
          p.start &&
          daysBetween(p.start, p.end) >= 250 &&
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
  const bank = +cik === 19617 && a ? interestYtd(facts, ticker, a.end) : undefined;
  if (bank) out.push(bank);
  else if (lastNine && (!a || daysBetween(lastNine.end, a.end) <= 115)) {
    const three = qs.filter((q) => q.start! >= lastNine.start! && q.end <= lastNine.end);
    if (
      three.length === 3 &&
      three.every((q) => {
        if (q.concept === lastNine.concept) return true;
        // A second tag is interchangeable only when the same filing
        // provides that exact amount for the identical standalone quarter.
        const [taxonomy, tag] = lastNine.concept.split(":");
        const same = facts.facts[taxonomy]?.[tag]?.units.USD?.filter(
          (p) => p.accn === q.accession && p.start === q.start && p.end === q.end,
        );
        return same?.length && same.every((p) => p.val === q.value);
      }) &&
      three[0].start === lastNine.start &&
      three[2].end === lastNine.end &&
      three.slice(1).every((q, i) => daysBetween(three[i].end, q.start!) === 1)
    ) {
      const sum = three.reduce((t, q) => t + q.value, 0);
      out.push({
        ticker,
        check:
          daysBetween(lastNine.start!, lastNine.end) < 260
            ? "Q1 + Q2 + Q3 revenue = 36-week total"
            : "Q1 + Q2 + Q3 revenue = nine-month total",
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
      detail: lastNine
        ? "No recent nine-month figure. Last filed period ended " + lastNine.end
        : "no nine-month figure",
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
      const rows = identityChecks(
        ticker,
        await withPredecessor(ticker, file, sources.loadCompanyFacts),
        e.cik,
      );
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
