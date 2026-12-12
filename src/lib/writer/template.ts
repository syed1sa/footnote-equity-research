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
    has(r.operatingMargin) && `Operating margin was ${v(r.operatingMargin)}${c(r.operatingMargin)}.`,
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
    has(market.volatility) && `Annualised volatility over the past year was ${v(market.volatility)}${c(market.volatility)}.`,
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
  para("peers", "Peer comparison", peerLines);

  const newsLines = ctx.news.slice(0, 4).map((n) => `${n.publisher} reported: "${n.title.replace(/"/g, "'")}" [${n.id}].`);
  para("news", "Recent news", newsLines);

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
