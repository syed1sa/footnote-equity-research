// Shared types for the research pipeline. Everything the writer is allowed to
// say comes from a Fact, and every Fact carries the source it came from.

export type SourceKind = "sec-xbrl" | "sec-filing" | "market-data" | "news" | "computed";

export interface Source {
  kind: SourceKind;
  /** Human-readable title, e.g. "NVIDIA Corp 10-K for FY2025". */
  title: string;
  /** Link a reader can open to check the number. */
  url?: string;
  /** Publisher or provider, e.g. "SEC EDGAR", "Financial Modeling Prep". */
  provider: string;
  form?: string;
  accession?: string;
  filed?: string;
  /** XBRL concept name for SEC numbers, e.g. us-gaap:Revenues. */
  concept?: string;
  /** For computed facts: how it was calculated and from which fact ids. */
  formula?: string;
  inputs?: string[];
  start?: string;
  end?: string;
  selection?: string;
  series?: PricePoint[];
}

export type Unit = "USD" | "USD/share" | "shares" | "ratio" | "percent" | "x" | "count" | "text";

export interface Fact {
  /** Stable short id used in citations, e.g. "F12". */
  id: string;
  /** Machine key, e.g. "revenue.FY2025". */
  key: string;
  label: string;
  value: number | string;
  unit: Unit;
  /** Fiscal period label, e.g. "FY2025", "Q3 FY2026", "TTM", "as of 2026-12-11". */
  period?: string;
  source: Source;
}

export interface FilingRef {
  form: string;
  filed: string;
  reportDate?: string;
  accession: string;
  url: string;
  description?: string;
}

export interface CompanyProfile {
  ticker: string;
  cik: string;
  name: string;
  exchange?: string;
  sic?: string;
  sicDescription?: string;
  fiscalYearEnd?: string;
  stateOfIncorporation?: string;
  website?: string;
  tickers?: string[];
  filings: FilingRef[];
}

export interface AnnualRow {
  fy: number;
  periodEnd: string;
  periodStart?: string;
  currentDebt?: number;
  shortBorrowings?: number;
  interestPaid?: number;
  issuance?: number;
  revenue?: number;
  costOfRevenue?: number;
  grossProfit?: number;
  operatingIncome?: number;
  netIncome?: number;
  consolidatedProfit?: number;
  basicIncome?: number;
  epsDiluted?: number;
  operatingCashFlow?: number;
  capex?: number;
  freeCashFlow?: number;
  totalAssets?: number;
  totalLiabilities?: number;
  equity?: number;
  currentAssets?: number;
  currentLiabilities?: number;
  cash?: number;
  longTermDebt?: number;
  researchAndDevelopment?: number;
  dilutedShares?: number;
  /** Fact ids for each field, so charts and tables can cite them. */
  factIds: Partial<Record<keyof Omit<AnnualRow, "fy" | "periodEnd" | "factIds">, string>>;
}

export interface QuarterRow {
  label: string;
  end: string;
  revenue?: number;
  netIncome?: number;
  /** True when the quarter was derived as the full year minus nine months. */
  derived?: boolean;
  derivedItems?: ("netIncome" | "revenue")[];
  factIds: { revenue?: string; netIncome?: string };
}

export interface PricePoint {
  date: string;
  close: number;
  adjusted?: number;
  split?: number;
  dividend?: number;
}

export interface NewsItem {
  id: string;
  title: string;
  url: string;
  publisher: string;
  published: string;
  summary?: string;
  sentiment?: "positive" | "negative" | "neutral";
  materiality?: "high" | "medium" | "low";
  why?: string;
}

export interface PeerRow {
  ticker: string;
  /** True for the company being researched (shown first in the peer table). */
  isSubject?: boolean;
  cik?: string;
  basis?: string;
  quoteDate?: string;
  earningsEnd?: string;
  salesEnd?: string;
  periodEnd?: string;
  reason?: string;
  name: string;
  fy?: number;
  revenue?: number;
  revenueGrowth?: number;
  grossMargin?: number;
  operatingMargin?: number;
  netMargin?: number;
  roe?: number;
  marketCap?: number;
  pe?: number;
  ps?: number;
  factIds: Record<string, string>;
}

export interface NoteParagraph {
  text: string;
}

export interface NoteSection {
  id: string;
  title: string;
  paragraphs: NoteParagraph[];
}

export interface ResearchNote {
  headline: string;
  summary: string;
  sections: NoteSection[];
  writer: "llm" | "template";
  model?: string;
}

export interface CheckIssue {
  severity: "error" | "warning";
  sectionId: string;
  message: string;
  excerpt: string;
}

export interface CheckReport {
  numbersFound: number;
  numbersVerified: number;
  citationsFound: number;
  citationsValid: number;
  uncitedSentences: number;
  issues: CheckIssue[];
  unassessed: number;
  status: "consistent" | "review" | "unassessed";
}

export interface ResearchReport {
  schemaVersion: 2;
  generatorVersion?: string;
  origin: "demo" | "live" | "unknown";
  imported?: boolean;
  referenceOnly?: boolean;
  scenario?: import("./finance/valuation").DcfAssumptions;
  runId: string;
  withheld?: boolean;
  generatedAt: string;
  profile: CompanyProfile;
  facts: Fact[];
  annual: AnnualRow[];
  quarters: QuarterRow[];
  prices: PricePoint[];
  news: NewsItem[];
  peers: PeerRow[];
  /** Filings the writer could cite, with their S ids. */
  filings: (FilingRef & { id: string })[];
  note: ResearchNote;
  check: CheckReport;
  warnings: string[];
  durationMs: number;
  /** Inputs for the interactive DCF panel (missing without prices or free cash flow). */
  valuation?: import("./finance/valuation").ValuationInputs;
  equityModel?: import("./finance/equity").EquityModel;
  bookMultiple?: number;
  earningsMultiple?: number;
  /** Piotroski tests and accruals for the latest year. */
  quality?: import("./finance/quality").QualityResult;
}

export type AgentId =
  "resolver" | "filings" | "financials" | "market" | "news" | "peers" | "writer" | "checker";

export type PipelineEvent =
  | {
      type: "agent";
      agent: AgentId;
      status: "running" | "done" | "skipped" | "error";
      message?: string;
      ms?: number;
    }
  | { type: "log"; agent: AgentId; message: string }
  | { type: "result"; report: ResearchReport }
  | { type: "error"; message: string };
