import { formatFactValue } from "../facts";
import type { Fact, NoteSection, ResearchNote } from "../types";
import type { WriterContext } from "./context";

// A deterministic writer used when no AI key is set (and as a baseline in the
// evals). It only ever states facts from the ledger, so it should always pass
// the fact-checker with a perfect score.

const c = (...facts: (Fact | undefined)[]) => {
  const ids = facts.filter(Boolean).map((f) => f!.id);
  return ids.length ? ` [${ids.join(", ")}]` : "";
};
const v = (f?: Fact) => (f ? formatFactValue(f) : "");
const has = (...f: (Fact | undefined)[]) => f.every(Boolean);
/** A margin change fact written as percentage points, e.g. "2.5 percentage points". */
const pts = (f?: Fact) => (typeof f?.value === "number" ? `${Math.abs(f.value * 100).toFixed(1)} percentage points` : "");

export function templateNote(ctx: WriterContext): ResearchNote {
  const { profile, fin, market } = ctx;
  const byId = new Map(ctx.facts.map((f) => [f.id, f]));
  const cur = fin.annual[fin.annual.length - 1];
  const fy = cur ? `FY${cur.fy}` : "the latest year";
  const get = (id?: string) => (id ? byId.get(id) : undefined);
  const r = fin.ratios;
  const rev = get(cur?.factIds.revenue);
  const ni = get(cur?.factIds.netIncome);
  const eps = get(cur?.factIds.epsDiluted);
  const fcf = get(cur?.factIds.freeCashFlow);
  const cash = get(cur?.factIds.cash);
  const debt = get(cur?.factIds.longTermDebt);
  const key = (k: string) => ctx.facts.find((f) => f.key === `${profile.ticker}.${k}`);
  const num = (f?: Fact) => (typeof f?.value === "number" ? f.value : undefined);
  const medPe = key("peerMedian.pe");
  const medOm = key("peerMedian.operatingMargin");
  const medGrowth = key("peerMedian.revenueGrowth");
  const pePrem = key("peerPremium.pe");
  const val = ctx.valuation ?? {};
  const q = ctx.quality ?? {};
  const sections: NoteSection[] = [];
  const para = (id: string, title: string, sentences: (string | false | undefined)[]) => {
    const text = sentences.filter(Boolean).join(" ");
    if (text) sections.push({ id, title, paragraphs: [{ text }] });
  };

  const latest = ctx.filings[0];
  para("overview", "Company overview", [
    `${profile.name} (${profile.ticker}${profile.exchange ? `, ${profile.exchange}` : ""}) files with the SEC${profile.sicDescription ? ` under the industry code for ${profile.sicDescription.toLowerCase()}` : ""}${latest ? `, and its most recent key filing is a ${latest.form} filed on ${latest.filed} [${latest.id}]` : ""}.`,
  ]);

  para("performance", "Growth", [
    has(rev) && `Revenue for ${fy} was ${v(rev)}${c(rev)}.`,
    has(r.revenueGrowth) && `That is a change of ${v(r.revenueGrowth)} on the prior year${c(r.revenueGrowth)}.`,
    has(r.revenueCagr) && `From ${r.revenueCagr!.period ?? "the first year shown"}, revenue grew at a compound annual rate of ${v(r.revenueCagr)}${c(r.revenueCagr)}.`,
    has(fin.ttm.revenue) && `Revenue over the trailing twelve months reached ${v(fin.ttm.revenue)}${c(fin.ttm.revenue)}.`,
    has(ni) && `Net income for ${fy} was ${v(ni)}${c(ni)}${has(r.netIncomeGrowth) ? `, a change of ${v(r.netIncomeGrowth)} on the prior year${c(r.netIncomeGrowth)}` : ""}.`,
    has(eps) && `Diluted EPS was ${v(eps)}${c(eps)}.`,
  ]);

  para("profitability", "Profitability and cash generation", [
    has(r.grossMargin) && `Gross margin was ${v(r.grossMargin)}${c(r.grossMargin)}.`,
    has(r.operatingMargin) &&
      `Operating margin was ${v(r.operatingMargin)}${c(r.operatingMargin)}${
        has(r.operatingMarginChange) ? `, ${num(r.operatingMarginChange)! >= 0 ? "up" : "down"} ${pts(r.operatingMarginChange)} on the prior year${c(r.operatingMarginChange)}` : ""
      }.`,
    has(r.netMargin) && `Net margin was ${v(r.netMargin)}${c(r.netMargin)}.`,
    has(fcf) && `Free cash flow was ${v(fcf)}${c(fcf)}${has(r.fcfMargin) ? `, or ${v(r.fcfMargin)} of revenue${c(r.fcfMargin)}` : ""}.`,
    has(r.roe) && `Return on average equity was ${v(r.roe)}${c(r.roe)}.`,
    has(r.rdIntensity) && `R&D spending was ${v(r.rdIntensity)} of revenue${c(r.rdIntensity)}.`,
  ]);

  para("balance-sheet", "Balance sheet", [
    has(cash) && `Cash and equivalents stood at ${v(cash)} at the end of ${fy}${c(cash)}.`,
    has(debt) && `Long-term debt was ${v(debt)}${c(debt)}.`,
    has(r.currentRatio) && `The current ratio was ${v(r.currentRatio)}${c(r.currentRatio)}.`,
    has(r.liabilitiesToAssets) && `Liabilities made up ${v(r.liabilitiesToAssets)} of total assets${c(r.liabilitiesToAssets)}.`,
  ]);

  para("valuation", "Market and valuation", [
    has(market.lastClose) && `The shares last closed at ${v(market.lastClose)}${c(market.lastClose)}.`,
    has(market.return1y) && `The one-year price return was ${v(market.return1y)}${c(market.return1y)}.`,
    has(market.marketCap) && `That gives a market value of ${v(market.marketCap)}${c(market.marketCap)}.`,
    has(market.pe) && `The price to earnings multiple is ${v(market.pe)}${c(market.pe)}.`,
    has(market.ps) && `The price to sales multiple is ${v(market.ps)}${c(market.ps)}.`,
    has(pePrem, medPe) &&
      `Against a peer median P/E of ${v(medPe)}${c(medPe)}, the shares trade at a ${num(pePrem)! >= 0 ? "premium" : "discount"} of ${v(pePrem).replace("-", "")}${c(pePrem)}.`,
    has(market.volatility) && `Annualised volatility over the past year was ${v(market.volatility)}${c(market.volatility)}.`,
    has(val.enterpriseValue) && `Enterprise value, which adds long-term debt and subtracts cash, is ${v(val.enterpriseValue)}${c(val.enterpriseValue)}.`,
    has(val.evToFcf) && `That is ${v(val.evToFcf)} free cash flow${c(val.evToFcf)}.`,
    has(val.impliedGrowth) &&
      `A reverse discounted cash flow model suggests the price assumes free cash flow grows about ${v(val.impliedGrowth)} a year for the next decade${c(val.impliedGrowth)}${
        has(r.revenueCagr) ? `, against historical revenue growth of ${v(r.revenueCagr)} a year${c(r.revenueCagr)}` : ""
      }.`,
  ]);

  para("quality", "Earnings quality", [
    has(q.fScore) && `${profile.name} passes ${num(q.fScore)} of the ${q.fScore!.label.match(/of (\d+) tests/)?.[1] ?? ""} Piotroski tests that could be run on the ${fy} accounts${c(q.fScore)}, a nine-point screen of profitability, balance sheet strength and efficiency.`,
    has(q.cashConversion) && `Operating cash flow was ${v(q.cashConversion)} net income${c(q.cashConversion)}, ${num(q.cashConversion)! >= 1 ? "so reported profit is backed by cash" : "so part of reported profit has not yet turned into cash"}.`,
    has(q.accruals) && `The accruals ratio was ${v(q.accruals)} of average assets${c(q.accruals)}; ${num(q.accruals)! > 0.05 ? "high accruals often come before weaker earnings" : "a low or negative figure points to conservative earnings"}.`,
  ]);

  const peerLines = ctx.peers
    .filter((p) => !p.isSubject)
    .filter((p) => p.factIds.operatingMargin || p.factIds.revenueGrowth)
    .slice(0, 5)
    .map((p) => {
      const om = get(p.factIds.operatingMargin);
      const g = get(p.factIds.revenueGrowth);
      const bits = [g && `revenue growth of ${v(g)}`, om && `an operating margin of ${v(om)}`].filter(Boolean).join(" and ");
      return bits ? `${p.name} (${p.ticker}) reported ${bits}${c(g, om)}.` : undefined;
    });
  para("peers", "Peer comparison", [
    has(medGrowth, r.revenueGrowth) &&
      `Revenue growth of ${v(r.revenueGrowth)}${c(r.revenueGrowth)} compares with a peer median of ${v(medGrowth)}${c(medGrowth)}.`,
    has(medOm, r.operatingMargin) &&
      `The operating margin of ${v(r.operatingMargin)}${c(r.operatingMargin)} compares with a peer median of ${v(medOm)}${c(medOm)}.`,
    ...peerLines,
  ]);

  const newsLines = ctx.news.slice(0, 4).map((n) => `${n.publisher} reported: "${n.title.replace(/"/g, "'")}" [${n.id}].`);
  para("news", "Recent news", newsLines);

  // Risks: simple, transparent rules over the computed facts.
  const risks: (string | false | undefined)[] = [
    num(r.operatingMarginChange) !== undefined && num(r.operatingMarginChange)! < -0.02 &&
      `Operating margin fell ${pts(r.operatingMarginChange)} in ${fy}${c(r.operatingMarginChange)}, which needs explaining in the next filings.`,
    num(r.revenueGrowth) !== undefined && num(r.revenueGrowth)! < 0 && `Revenue declined ${v(r.revenueGrowth).replace("-", "")} year on year${c(r.revenueGrowth)}.`,
    num(r.debtToEquity) !== undefined && num(r.debtToEquity)! > 1 && `Long-term debt is ${v(r.debtToEquity)} times equity${c(r.debtToEquity)}, which leaves less room if earnings fall.`,
    num(r.currentRatio) !== undefined && num(r.currentRatio)! < 1 && `Current liabilities exceed current assets, with a current ratio of ${v(r.currentRatio)}${c(r.currentRatio)}.`,
    num(pePrem) !== undefined && num(pePrem)! > 0.3 &&
      `At a ${v(pePrem)} P/E premium to peers${c(pePrem)}, the valuation assumes growth stays ahead of the group; a slowdown could hit the multiple.`,
    num(market.volatility) !== undefined && num(market.volatility)! > 0.45 && `The shares are volatile, with annualised volatility of ${v(market.volatility)}${c(market.volatility)}.`,
    num(market.maxDrawdown) !== undefined && num(market.maxDrawdown)! < -0.25 &&
      `The shares fell as much as ${v(market.maxDrawdown).replace("-", "")} from a peak in the past year${c(market.maxDrawdown)}.`,
    num(q.fScore) !== undefined && num(q.fScore)! <= 3 && `The company passes only ${num(q.fScore)} of the Piotroski tests${c(q.fScore)}, a weak result for financial strength.`,
    num(q.accruals) !== undefined && num(q.accruals)! > 0.08 && `Earnings run well ahead of cash, with an accruals ratio of ${v(q.accruals)}${c(q.accruals)}.`,
    num(val.impliedGrowth) !== undefined && num(r.revenueCagr) !== undefined && num(val.impliedGrowth)! > num(r.revenueCagr)! + 0.05 &&
      `The price implies free cash flow growth of ${v(val.impliedGrowth)} a year${c(val.impliedGrowth)}, well above the historical revenue growth rate of ${v(r.revenueCagr)}${c(r.revenueCagr)}.`,
    ...ctx.news
      .filter((n) => n.sentiment === "negative" && n.materiality !== "low")
      .slice(0, 2)
      .map((n) => `Negative news to follow: "${n.title.replace(/"/g, "'")}" [${n.id}].`),
  ];
  if (!risks.some(Boolean) && has(rev)) risks.push(`No rule-based warning signs were triggered by the ${fy} figures${c(rev)}; that is a screen, not a guarantee.`);
  para("risks", "Risks flagged by the data", risks);

  const nextFiling = ctx.filings.find((f) => f.form === "10-Q" || f.form === "10-K");
  para("watch", "What to watch", [
    has(fin.ttm.revenue) && `Whether trailing revenue keeps rising from ${v(fin.ttm.revenue)}${c(fin.ttm.revenue)} in the next quarterly report.`,
    has(r.operatingMargin) && `Whether the operating margin holds near ${v(r.operatingMargin)}${c(r.operatingMargin)}.`,
    nextFiling && `The latest periodic report on file is the ${nextFiling.form} filed on ${nextFiling.filed} [${nextFiling.id}]; the next one will update these figures.`,
  ]);

  const summaryBits = [
    has(rev) && `${profile.name} reported ${fy} revenue of ${v(rev)}${c(rev)}`,
    has(r.operatingMargin) && `an operating margin of ${v(r.operatingMargin)}${c(r.operatingMargin)}`,
  ].filter(Boolean);

  return {
    headline: `${profile.name}: data summary from SEC filings`,
    stance: "balanced",
    summary: summaryBits.length ? `${summaryBits.join(" with ")}.` : `${profile.name} data summary.`,
    sections,
    writer: "template",
  };
}
