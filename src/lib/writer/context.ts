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
