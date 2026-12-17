import { formatFactValue } from "../facts";
import type { Financials } from "../finance/statements";
import type { CompanyProfile, Fact, FilingRef, NewsItem, PeerRow } from "../types";

export interface MarketFacts {
  lastClose?: Fact;
  return1y?: Fact;
  high52?: Fact;
  low52?: Fact;
  volatility?: Fact;
  maxDrawdown?: Fact;
  marketCap?: Fact;
  pe?: Fact;
  ps?: Fact;
  fcfYield?: Fact;
}

export interface WriterContext {
  profile: CompanyProfile;
  facts: Fact[];
  fin: Financials;
  market: MarketFacts;
  peers: PeerRow[];
  news: NewsItem[];
  filings: (FilingRef & { id: string })[];
  /** Enterprise value, EV multiples and the reverse DCF growth rate. */
  valuation?: Record<string, Fact | undefined>;
  /** F-score, accruals ratio and cash conversion. */
  quality?: Record<string, Fact | undefined>;
}

/** The compact table the writer model sees. It can only cite ids from here. */
export function renderFactTable(ctx: WriterContext): string {
  const own = ctx.facts.filter((f) => f.key.startsWith(`${ctx.profile.ticker}.`));
  const peer = ctx.facts.filter((f) => f.key.startsWith("peer:"));
  const line = (f: Fact) =>
    `${f.id} | ${f.label} | ${f.period ?? ""} | ${formatFactValue(f)}${f.source.kind === "computed" ? ` | computed: ${f.source.formula}` : ""}`;
  const parts = [
    `COMPANY FACTS (id | label | period | value as you must write it)`,
    ...own.map(line),
  ];
  if (peer.length) {
    parts.push("", "PEER FACTS (key shows the peer ticker)");
    for (const f of peer) parts.push(`${line(f)} | ${f.key.split(".")[0].replace("peer:", "")}`);
  }
  if (ctx.news.length) {
    parts.push("", "NEWS (id | date | publisher | headline | triage)");
    for (const n of ctx.news)
      parts.push(`${n.id} | ${n.published.slice(0, 10)} | ${n.publisher} | ${n.title}${n.sentiment ? ` | ${n.sentiment}, ${n.materiality} materiality: ${n.why ?? ""}` : ""}`);
  }
  if (ctx.filings.length) {
    parts.push("", "FILINGS (id | form | filed | description)");
    for (const f of ctx.filings) parts.push(`${f.id} | ${f.form} | ${f.filed} | ${f.description ?? ""}`);
  }
  return parts.join("\n");
}
