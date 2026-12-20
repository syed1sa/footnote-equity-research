// Earnings-quality screens that accountants know: the Adapted checklist and
// the accruals ratio. Both use only reported annual figures, and each test
// keeps the fact ids it was computed from.

import type { FactStore } from "../facts";
import type { AnnualRow, Fact } from "../types";
import { consecutive } from "./periods";
import { isNum, safeDiv } from "./math";

export interface QualityTest {
  key: string;
  group: "Profitability" | "Leverage and liquidity" | "Operating efficiency";
  label: string;
  /** undefined means the data needed for this test was missing. */
  pass?: boolean;
  detail: string;
  factIds: string[];
}

export interface QualityResult {
  tests: QualityTest[];
  passed: number;
  available: number;
  scoreFactId?: string;
  accrualsFactId?: string;
  cashConversionFactId?: string;
  fy: number;
}

const pct = (x?: number) => (isNum(x) ? `${(x * 100).toFixed(1)}%` : "n/a");
const num2 = (x?: number) => (isNum(x) ? x.toFixed(2) : "n/a");

/**
 * The nine adapted checks on the latest year against the one before it.
 * ROA and asset turnover use year-end assets in both years, so the year on
 * year comparisons are like for like.
 */
export function piotroski(cur: AnnualRow, prev?: AnnualRow): QualityTest[] {
  if (!consecutive(prev, cur)) prev = undefined;
  const ids = (...pairs: [AnnualRow | undefined, keyof AnnualRow["factIds"]][]) =>
    pairs.map(([r, k]) => r?.factIds[k]).filter((x): x is string => Boolean(x));
  const roa = (r?: AnnualRow) => safeDiv(r?.netIncome, r?.totalAssets);
  const lev = (r?: AnnualRow) => (r && isNum(r.totalAssets) ? safeDiv(r.longTermDebt, r.totalAssets) : undefined);
  const cr = (r?: AnnualRow) => safeDiv(r?.currentAssets, r?.currentLiabilities);
  const gm = (r?: AnnualRow) => safeDiv(r?.grossProfit, r?.revenue);
  const at = (r?: AnnualRow) => safeDiv(r?.revenue, r?.totalAssets);
  const cmp = (a?: number, b?: number, better: "up" | "down" = "up") =>
    !isNum(a) || !isNum(b) ? undefined : better === "up" ? a > b : a < b;

  const t: QualityTest[] = [];
  t.push({
    key: "roaPositive",
    group: "Profitability",
    label: "Return on assets is positive",
    pass: isNum(roa(cur)) ? roa(cur)! > 0 : undefined,
    detail: `ROA ${pct(roa(cur))}`,
    factIds: ids([cur, "netIncome"], [cur, "totalAssets"]),
  });
  t.push({
    key: "cfoPositive",
    group: "Profitability",
    label: "Operating cash flow is positive",
    pass: isNum(cur.operatingCashFlow) ? cur.operatingCashFlow > 0 : undefined,
    detail: isNum(cur.operatingCashFlow)
      ? cur.operatingCashFlow > 0
        ? "positive"
        : cur.operatingCashFlow === 0
          ? "zero"
          : "negative"
      : "n/a",
    factIds: ids([cur, "operatingCashFlow"]),
  });
  t.push({
    key: "roaRising",
    group: "Profitability",
    label: "Return on assets improved",
    pass: cmp(roa(cur), roa(prev)),
    detail: `${pct(roa(prev))} to ${pct(roa(cur))}`,
    factIds: ids([cur, "netIncome"], [cur, "totalAssets"], [prev, "netIncome"], [prev, "totalAssets"]),
  });
  t.push({
    key: "cashBeatsEarnings",
    group: "Profitability",
    label: "Operating cash flow exceeds net income",
    pass: cmp(cur.operatingCashFlow, cur.netIncome),
    detail: "Operating cash flow compared with net income",
    factIds: ids([cur, "operatingCashFlow"], [cur, "netIncome"]),
  });
  t.push({
    key: "leverageFalling",
    group: "Leverage and liquidity",
    label: "Noncurrent debt / year-end assets fell",
    pass: cmp(lev(cur), lev(prev), "down"),
    detail: `${pct(lev(prev))} to ${pct(lev(cur))}`,
    factIds: ids([cur, "longTermDebt"], [cur, "totalAssets"], [prev, "longTermDebt"], [prev, "totalAssets"]),
  });
  t.push({
    key: "liquidityRising",
    group: "Leverage and liquidity",
    label: "Current ratio improved",
    pass: cmp(cr(cur), cr(prev)),
    detail: `${num2(cr(prev))} to ${num2(cr(cur))}`,
    factIds: ids(
      [cur, "currentAssets"],
      [cur, "currentLiabilities"],
      [prev, "currentAssets"],
      [prev, "currentLiabilities"],
    ),
  });
  t.push({
    key: "noDilution",
    group: "Leverage and liquidity",
    label: isNum(cur.issuance)
      ? "No issuance proceeds and diluted shares grew at most 0.5%"
      : "Diluted weighted shares grew at most 0.5% (issuance untested)",
    // Allow 0.5% for rounding in weighted averages.
    pass:
      isNum(cur.issuance) && cur.issuance > 0
        ? false
        : isNum(cur.dilutedShares) && isNum(prev?.dilutedShares) && prev.dilutedShares > 0
          ? cur.dilutedShares <= prev!.dilutedShares * 1.005
          : undefined,
    detail:
      cur.issuance && cur.issuance > 0
        ? "Reported common stock issuance"
        : isNum(cur.dilutedShares) && isNum(prev?.dilutedShares)
          ? `${pct(cur.dilutedShares / prev!.dilutedShares - 1)} change`
          : "n/a",
    factIds: ids([cur, "issuance"], [cur, "dilutedShares"], [prev, "dilutedShares"]),
  });
  t.push({
    key: "grossMarginRising",
    group: "Operating efficiency",
    label: "Gross margin improved",
    pass: cmp(gm(cur), gm(prev)),
    detail: `${pct(gm(prev))} to ${pct(gm(cur))}`,
    factIds: ids([cur, "grossProfit"], [cur, "revenue"], [prev, "grossProfit"], [prev, "revenue"]),
  });
  t.push({
    key: "turnoverRising",
    group: "Operating efficiency",
    label: "Asset turnover improved",
    pass: cmp(at(cur), at(prev)),
    detail: `${num2(at(prev))} to ${num2(at(cur))}`,
    factIds: ids([cur, "revenue"], [cur, "totalAssets"], [prev, "revenue"], [prev, "totalAssets"]),
  });
  return t;
}

/** Runs the quality screens and stores the score and accruals as cited facts. */
export function computeQuality(
  store: FactStore,
  ticker: string,
  annual: AnnualRow[],
): { result?: QualityResult; facts: Record<string, Fact | undefined> } {
  const facts: Record<string, Fact | undefined> = {};
  const cur = annual[annual.length - 1];
  const prev = consecutive(annual.at(-2), cur) ? annual.at(-2) : undefined;
  if (!cur) return { facts };
  const p = `FY${cur.fy}`;
  const tests = piotroski(cur, prev);
  const known = tests.filter((t) => t.pass !== undefined);
  const passed = known.filter((t) => t.pass).length;
  const inputs = [...new Set(known.flatMap((t) => t.factIds))];
  // A score requires all nine checks.
  if (known.length === tests.length) {
    facts.fScore = store.addComputed(
      `${ticker}.quality.fScore.${p}`,
      `Adapted checklist (${passed} of ${known.length} tests passed)`,
      passed,
      "count",
      `count of adapted checks passed, ${p} against FY${prev?.fy}`,
      inputs,
      p,
    );
  }
  const avgAssets = isNum(cur.totalAssets)
    ? isNum(prev?.totalAssets)
      ? (cur.totalAssets + prev!.totalAssets!) / 2
      : undefined
    : undefined;
  facts.accruals = store.addComputed(
    `${ticker}.quality.accruals.${p}`,
    "Accruals ratio (net income minus operating cash flow, over average assets)",
    isNum(cur.netIncome) && isNum(cur.operatingCashFlow)
      ? safeDiv(cur.netIncome - cur.operatingCashFlow, avgAssets)
      : undefined,
    "percent",
    "(net income - operating cash flow) / average total assets",
    [cur.factIds.netIncome, cur.factIds.operatingCashFlow, cur.factIds.totalAssets, prev?.factIds.totalAssets],
    p,
  );
  facts.cashConversion =
    isNum(cur.netIncome) && cur.netIncome > 0
      ? store.addComputed(
          `${ticker}.quality.cashConversion.${p}`,
          "Cash conversion (operating cash flow / net income)",
          safeDiv(cur.operatingCashFlow, cur.netIncome),
          "x",
          "operating cash flow / net income",
          [cur.factIds.operatingCashFlow, cur.factIds.netIncome],
          p,
        )
      : undefined;
  return {
    facts,
    result: {
      tests,
      passed,
      available: known.length,
      scoreFactId: facts.fScore?.id,
      accrualsFactId: facts.accruals?.id,
      cashConversionFactId: facts.cashConversion?.id,
      fy: cur.fy,
    },
  };
}
