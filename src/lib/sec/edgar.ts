import { fetchCached } from "../http";
import type { CompanyProfile, FilingRef } from "../types";

// SEC EDGAR is free and needs no key, but the SEC asks every client to send a
// User-Agent with a contact address. Set SEC_USER_AGENT, e.g.
// "Equity Analyst Demo you@example.com".
export function secHeaders(): Record<string, string> {
  const identity = process.env.SEC_USER_AGENT;
  if (!identity?.match(/\S+@\S+\.\S+/)) throw Error("SEC contact identity missing");
  return {
    "User-Agent": identity,
    Accept: "application/json, text/html;q=0.9",
  };
}

export const padCik = (cik: string | number) => String(cik).replace(/^0+/, "").padStart(10, "0");
export const stripCik = (cik: string | number) => String(Number(cik));

export function filingIndexUrl(cik: string, accession: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${stripCik(cik)}/${accession.replace(/-/g, "")}/${accession}-index.htm`;
}

export function filingDocUrl(cik: string, accession: string, doc: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${stripCik(cik)}/${accession.replace(/-/g, "")}/${doc}`;
}

export interface TickerEntry {
  cik: string;
  name: string;
  ticker: string;
  exchange: string;
}

interface TickerExchangeFile {
  fields: string[];
  data: (string | number)[][];
}

export function parseTickerFile(file: TickerExchangeFile): TickerEntry[] {
  const i = {
    cik: file.fields.indexOf("cik"),
    name: file.fields.indexOf("name"),
    ticker: file.fields.indexOf("ticker"),
    exchange: file.fields.indexOf("exchange"),
  };
  return file.data.map((row) => ({
    cik: padCik(row[i.cik]),
    name: String(row[i.name]),
    ticker: String(row[i.ticker]).toUpperCase(),
    exchange: String(row[i.exchange] ?? ""),
  }));
}

let cachedFile: TickerExchangeFile | undefined;
let cachedEntries: TickerEntry[] = [];
export async function loadTickers(): Promise<TickerEntry[]> {
  const file = await fetchCached<TickerExchangeFile>(
    "https://www.sec.gov/files/company_tickers_exchange.json",
    {
      headers: secHeaders(),
      revalidate: 0,
    },
  );
  if (file !== cachedFile) {
    cachedEntries = parseTickerFile(file);
    cachedFile = file;
  }
  return cachedEntries;
}

/** Finds a company by exact ticker first, then by name. */
export function matchTicker(entries: TickerEntry[], query: string): TickerEntry | undefined {
  const q = query.trim().toUpperCase().replace(/\s+/g, " ");
  if (!q) return undefined;
  const exact = entries.find((e) => e.ticker === q || e.ticker === q.replace(".", "-"));
  if (exact) return exact;
  const byName = entries.filter((e) => e.name.toUpperCase().startsWith(q));
  const matches = byName.length ? byName : entries.filter((e) => e.name.toUpperCase().includes(q));
  return matches.length === 1 ? matches[0] : undefined;
}

export function searchTickers(entries: TickerEntry[], query: string, limit = 8): TickerEntry[] {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  const scored = entries
    .map((e) => {
      let s = 0;
      if (e.ticker === q) s = 100;
      else if (e.ticker.startsWith(q)) s = 60 - e.ticker.length;
      else if (e.name.toUpperCase().startsWith(q)) s = 40;
      else if (e.name.toUpperCase().includes(q)) s = 20;
      return { e, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
  const seen = new Set<string>();
  const out: TickerEntry[] = [];
  for (const { e } of scored) {
    if (seen.has(e.ticker)) continue;
    seen.add(e.ticker);
    out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}

export interface SubmissionsFile {
  cik: string;
  name: string;
  tickers?: string[];
  exchanges?: string[];
  sic?: string;
  sicDescription?: string;
  fiscalYearEnd?: string;
  stateOfIncorporation?: string;
  website?: string;
  filings: {
    recent: {
      accessionNumber: string[];
      filingDate: string[];
      reportDate: string[];
      form: string[];
      primaryDocument: string[];
      primaryDocDescription: string[];
    };
  };
}

const KEY_FORMS = new Set([
  "10-K",
  "10-Q",
  "10-KT",
  "8-K",
  "8-K12B",
  "20-F",
  "40-F",
  "6-K",
  "10-K/A",
  "DEF 14A",
]);

export function parseSubmissions(entry: TickerEntry, s: SubmissionsFile): CompanyProfile {
  const r = s.filings.recent;
  const filings: FilingRef[] = [];
  // A stream of current reports can otherwise displace every annual or
  // quarterly filing. Keep a reserved slot for each primary form.
  const primary = new Set(["10-K", "10-KT", "10-Q", "20-F", "40-F", "8-K12B"]);
  for (let i = 0; i < r.accessionNumber.length; i++) {
    if (!KEY_FORMS.has(r.form[i])) continue;
    if (filings.length >= 60 && !primary.has(r.form[i])) continue;
    primary.delete(r.form[i]);
    filings.push({
      form: r.form[i],
      filed: r.filingDate[i],
      reportDate: r.reportDate[i] || undefined,
      accession: r.accessionNumber[i],
      url: r.primaryDocument[i]
        ? filingDocUrl(entry.cik, r.accessionNumber[i], r.primaryDocument[i])
        : filingIndexUrl(entry.cik, r.accessionNumber[i]),
      description: r.primaryDocDescription[i] || undefined,
    });
  }
  return {
    ticker: entry.ticker,
    cik: entry.cik,
    name: s.name || entry.name,
    tickers: s.tickers,
    exchange: entry.exchange || s.exchanges?.[0],
    sic: s.sic,
    sicDescription: s.sicDescription,
    fiscalYearEnd: s.fiscalYearEnd,
    stateOfIncorporation: s.stateOfIncorporation,
    website: s.website || undefined,
    filings,
  };
}

export async function loadSubmissions(cik: string): Promise<SubmissionsFile> {
  return fetchCached<SubmissionsFile>(`https://data.sec.gov/submissions/CIK${padCik(cik)}.json`, {
    headers: secHeaders(),
  });
}

export interface CompanyFactsFile {
  cik: number;
  entityName: string;
  facts: Record<
    string,
    Record<string, { label?: string; description?: string; units: Record<string, XbrlPoint[]> }>
  >;
}

export interface XbrlPoint {
  selection?: string;
  sourceCik?: string;
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number;
  fp?: string;
  form: string;
  filed: string;
  frame?: string;
}

export async function loadCompanyFacts(cik: string): Promise<CompanyFactsFile> {
  return fetchCached<CompanyFactsFile>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${padCik(cik)}.json`, {
    headers: secHeaders(),
    timeoutMs: 30_000,
    revalidate: 0, // Company facts files are often over Next's 2 MB cache limit; the in-memory cache still applies.
  });
}
