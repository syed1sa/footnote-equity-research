import { formatFactValue } from "../facts";
import type { Fact, ResearchNote } from "../types";
import type { WriterContext } from "./context";

export const titles = {
  performance: "What changed",
  cash: "Cash and liquidity",
  quality: "Adapted quality checks",
  valuation: "Valuation inputs",
  market: "Market observations",
};
export type Topic = keyof typeof titles;
export function claim(f: Fact) {
  const ticker = f.key.split(".")[0].replace(/^peer:/, "");
  const label = f.key.endsWith(".valuation.impliedGrowth")
    ? "Growth implied by the reverse discounted cash flow scenario"
    : f.label;
  return `${ticker} · ${f.period ?? "Undated"} · ${label} was ${formatFactValue(f)} [${f.id}].`;
}
export function catalogue(ctx: WriterContext) {
  const cur = ctx.fin.annual.at(-1),
    r = ctx.fin.ratios;
  const get = (id?: string) => ctx.facts.find((f) => f.id === id);
  const groups: Record<Topic, (Fact | undefined)[]> = {
    performance: [
      get(cur?.factIds.revenue),
      r.revenueGrowth,
      get(cur?.factIds.netIncome),
      r.netIncomeGrowth,
      r.grossMargin,
      r.operatingMargin,
      r.netMargin,
      ctx.fin.ttm.revenue,
      ctx.fin.ttm.netIncome,
    ],
    cash: [
      get(cur?.factIds.operatingCashFlow),
      get(cur?.factIds.capex),
      get(cur?.factIds.freeCashFlow),
      r.currentRatio,
      r.debtToEquity,
    ],
    quality: [ctx.quality?.accruals, ctx.quality?.cashConversion, r.roe, r.roa],
    valuation: [
      ctx.valuation?.impliedGrowth,
      ctx.valuation?.enterpriseValue,
      ctx.valuation?.evToSales,
      ctx.valuation?.evToFcf,
    ],
    market: [
      ctx.market.marketCap,
      ctx.market.pe,
      ctx.market.ps,
      ctx.market.return1y,
      ctx.market.volatility,
      ctx.market.maxDrawdown,
    ],
  };
  return (Object.keys(groups) as Topic[])
    .map((id) => ({ id, facts: groups[id].filter((f): f is Fact => !!f) }))
    .filter((g) => g.facts.length);
}
export const headline = "Reported results and calculated measures";
export function renderPlan(groups: ReturnType<typeof catalogue>, model?: string): ResearchNote {
  const first = groups.find((g) => g.id === "performance")?.facts[0] ?? groups[0]?.facts[0];
  return {
    writer: model ? "llm" : "template",
    model,
    headline,
    summary: first ? claim(first) : "",
    sections: groups
      .map((g) => ({
        id: g.id,
        title: titles[g.id],
        paragraphs: g.facts.filter((f) => f !== first).map((f) => ({ text: claim(f) })),
      }))
      .filter((s) => s.paragraphs.length),
  };
}
export function consistentStructure(note: ResearchNote, facts: Fact[], ticker: string) {
  const byId = new Map(facts.filter((f) => f.key.startsWith(ticker + ".")).map((f) => [f.id, f]));
  const seen = new Set<string>();
  return (
    note.headline === headline &&
    new Set(note.sections.map((s) => s.id)).size === note.sections.length &&
    note.sections.every((s) => s.title === titles[s.id as Topic] && s.paragraphs.length > 0) &&
    [note.summary, ...note.sections.flatMap((s) => s.paragraphs.map((p) => p.text))].every((text) => {
      const id = text.match(/\[(F\d+)\]\.$/)?.[1] ?? "",
        f = byId.get(id);
      if (!f || seen.has(id) || claim(f) !== text) return false;
      seen.add(id);
      return true;
    })
  );
}
