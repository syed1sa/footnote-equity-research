import { fetchCached } from "../http";
import type { PricePoint } from "../types";

export interface PriceResult {
  provider: string;
  url: string;
  points: PricePoint[];
}

const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

function clean(points: PricePoint[]): PricePoint[] {
  return points
    .filter((p) => p.date && Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Tiingo daily prices: [{ date, close, adjClose }]. */
export function parseTiingo(rows: { date: string; close?: number; adjClose?: number }[]): PricePoint[] {
  return clean(rows.map((r) => ({ date: r.date.slice(0, 10), close: Number(r.adjClose ?? r.close) })));
}

/** Financial Modeling Prep: stable endpoint returns an array; the legacy one wraps it in `historical`. */
export function parseFmp(body: unknown): PricePoint[] {
  const rows = Array.isArray(body) ? body : ((body as { historical?: unknown[] })?.historical ?? []);
  return clean(
    (rows as { date: string; price?: number; close?: number; adjClose?: number }[]).map((r) => ({
      date: String(r.date).slice(0, 10),
      close: Number(r.adjClose ?? r.close ?? r.price),
    })),
  );
}

/** Stooq CSV: Date,Open,High,Low,Close,Volume */
export function parseStooqCsv(csv: string): PricePoint[] {
  const lines = csv.trim().split(/\r?\n/);
  const header = lines.shift()?.split(",").map((h) => h.trim().toLowerCase()) ?? [];
  const di = header.indexOf("date");
  const ci = header.indexOf("close");
  if (di < 0 || ci < 0) return [];
  return clean(lines.map((l) => l.split(",")).map((c) => ({ date: c[di], close: Number(c[ci]) })));
}

/**
 * Daily closes for about the last two years. Tries the configured provider
 * first (Tiingo, then FMP), then Stooq, which needs no key.
 */
export async function loadPrices(ticker: string): Promise<PriceResult | undefined> {
  const t = ticker.toUpperCase();
  const errors: string[] = [];

  if (process.env.TIINGO_API_KEY) {
    const url = `https://api.tiingo.com/tiingo/daily/${encodeURIComponent(t.replace(".", "-"))}/prices?startDate=${isoDaysAgo(800)}`;
    try {
      const rows = await fetchCached<{ date: string; close: number; adjClose: number }[]>(
        `${url}&token=${process.env.TIINGO_API_KEY}`,
        { revalidate: 3600 },
      );
      const points = parseTiingo(rows);
      if (points.length) return { provider: "Tiingo", url: `https://www.tiingo.com/${t.toLowerCase()}/overview`, points };
    } catch (e) {
      errors.push(`Tiingo: ${(e as Error).message}`);
    }
  }

  if (process.env.FMP_API_KEY) {
    const url = `https://financialmodelingprep.com/stable/historical-price-eod/light?symbol=${encodeURIComponent(t)}&from=${isoDaysAgo(800)}`;
    try {
      const body = await fetchCached(`${url}&apikey=${process.env.FMP_API_KEY}`, { revalidate: 3600 });
      const points = parseFmp(body);
      if (points.length) return { provider: "Financial Modeling Prep", url: `https://financialmodelingprep.com/financial-summary/${t}`, points };
    } catch (e) {
      errors.push(`FMP: ${(e as Error).message}`);
    }
  }

  const stooq = `https://stooq.com/q/d/l/?s=${encodeURIComponent(t.toLowerCase().replace(".", "-"))}.us&i=d&d1=${isoDaysAgo(800).replace(/-/g, "")}`;
  try {
    const csv = await fetchCached<string>(stooq, { as: "text", revalidate: 3600 });
    const points = parseStooqCsv(csv);
    if (points.length) return { provider: "Stooq", url: `https://stooq.com/q/?s=${t.toLowerCase()}.us`, points };
    errors.push("Stooq: no rows");
  } catch (e) {
    errors.push(`Stooq: ${(e as Error).message}`);
  }

  if (errors.length) console.warn(`[prices] ${t}: ${errors.join("; ")}`);
  return undefined;
}
