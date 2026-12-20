import { fetchCached } from "../http";
import type { PricePoint } from "../types";

export interface PriceResult {
  provider: string;
  url: string;
  points: PricePoint[];
  currency?: string;
  basis?: "raw" | "unknown";
  asOf?: string;
  fallback?: boolean;
  splitDates?: string[];
  session?: ReturnType<typeof parseSession>;
}

const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

export function clean(points: PricePoint[]): PricePoint[] {
  const unique = new Map<string, PricePoint>();
  for (const p of points)
    if (
      /^\d{4}-\d\d-\d\d$/.test(p.date) &&
      Number.isFinite(Date.parse(p.date)) &&
      Number.isFinite(p.close) &&
      p.close > 0
    )
      unique.set(p.date, p);
  return [...unique.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Tiingo daily prices: [{ date, close, adjClose }]. */
export function parseTiingo(
  rows: { date: string; close?: number; adjClose?: number; splitFactor?: number; divCash?: number }[],
): PricePoint[] {
  return clean(
    rows.map((r) => ({
      date: r.date.slice(0, 10),
      close: Number(r.close),
      adjusted: r.adjClose,
      split: r.splitFactor,
      dividend: r.divCash,
    })),
  );
}

/** Financial Modeling Prep: stable endpoint returns an array; the legacy one wraps it in `historical`. */
export function parseFmp(body: unknown): PricePoint[] {
  const rows = Array.isArray(body) ? body : ((body as { historical?: unknown[] })?.historical ?? []);
  return clean(
    (rows as { date: string; price?: number; close?: number; adjClose?: number }[]).map((r) => ({
      date: String(r.date).slice(0, 10),
      close: Number(r.close ?? r.price),
      adjusted: r.adjClose,
    })),
  );
}

/** Stooq CSV: Date,Open,High,Low,Close,Volume */
export function parseStooqCsv(csv: string): PricePoint[] {
  const lines = csv.trim().split(/\r?\n/);
  const header =
    lines
      .shift()
      ?.split(",")
      .map((h) => h.trim().toLowerCase()) ?? [];
  const di = header.indexOf("date");
  const ci = header.indexOf("close");
  if (di < 0 || ci < 0) return [];
  return clean(lines.map((l) => l.split(",")).map((c) => ({ date: c[di], close: Number(c[ci]) })));
}

/** Yahoo Finance chart API: parallel arrays of timestamps and (adjusted) closes. */
export function parseYahooChart(body: unknown): PricePoint[] {
  type Chart = {
    chart?: {
      result?: {
        timestamp?: number[];
        indicators?: {
          quote?: { close?: (number | null)[] }[];
          adjclose?: { adjclose?: (number | null)[] }[];
        };
      }[];
    };
  };
  const r = (body as Chart)?.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const closes = r?.indicators?.quote?.[0]?.close ?? [];
  const adjusted = r?.indicators?.adjclose?.[0]?.adjclose;
  return clean(
    ts.map((t, i) => ({
      date: new Date(t * 1000).toISOString().slice(0, 10),
      close: Number(closes[i] ?? NaN),
      adjusted: adjusted?.[i] ?? undefined,
    })),
  );
}

/** Stooq answers with an HTML page instead of CSV when it wants an API key (since early 2026). */
export const looksLikeHtml = (text: string) => /^\s*</.test(text);

/**
 * Daily closes for about the last two years. Tries the keyed providers first
 * (Tiingo, then FMP, then Stooq with a key), then Yahoo Finance's public chart
 * feed, then Stooq without a key. An unknown currency or basis is never silently assumed.
 */
export async function loadPrices(ticker: string): Promise<PriceResult | undefined> {
  const t = ticker.toUpperCase();
  const errors: string[] = [];
  let unconfirmed: PriceResult | undefined;

  if (process.env.TIINGO_API_KEY) {
    const url = `https://api.tiingo.com/tiingo/daily/${encodeURIComponent(t.replace(".", "-"))}/prices?startDate=${isoDaysAgo(800)}`;
    try {
      const rows = await fetchCached<{ date: string; close: number; adjClose: number; currency?: string }[]>(
        `${url}&token=${process.env.TIINGO_API_KEY}`,
        { revalidate: 3600 },
      );
      const points = parseTiingo(rows);
      if (points.length && rows.every((r) => r.currency === "USD"))
        return {
          provider: "Tiingo",
          basis: "raw",
          currency: "USD",
          splitDates: points.filter((p) => p.split && p.split !== 1).map((p) => p.date),
          url: `https://www.tiingo.com/${t.toLowerCase()}/overview`,
          points,
        };
      if (points.length) {
        unconfirmed = {
          provider: "Tiingo",
          basis: "raw",
          url: "https://www.tiingo.com/" + t.toLowerCase() + "/overview",
          points,
        };
      }
      errors.push(points.length ? "Tiingo currency unavailable" : "Tiingo empty");
    } catch (e) {
      errors.push(`Tiingo: ${(e as Error).message}`);
    }
  }

  if (process.env.FMP_API_KEY) {
    const url = `https://financialmodelingprep.com/stable/historical-price-eod/light?symbol=${encodeURIComponent(t)}&from=${isoDaysAgo(800)}`;
    try {
      const body = await fetchCached(`${url}&apikey=${process.env.FMP_API_KEY}`, { revalidate: 3600 });
      const points = parseFmp(body);
      if (points.length)
        unconfirmed ??= {
          provider: "Financial Modeling Prep",
          basis: "unknown",
          fallback: !!errors.length,
          url: `https://financialmodelingprep.com/financial-summary/${t}`,
          points,
        };
      errors.push(points.length ? "FMP quote basis unconfirmed" : "FMP empty");
    } catch (e) {
      errors.push(`FMP: ${(e as Error).message}`);
    }
  }

  const stooqKey = process.env.STOOQ_API_KEY
    ? `&apikey=${encodeURIComponent(process.env.STOOQ_API_KEY)}`
    : "";
  const stooqSymbol = `${t.toLowerCase().replace(".", "-")}.us`;
  const tryStooq = async () => {
    const stooq = `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSymbol)}&i=d&d1=${isoDaysAgo(800).replace(/-/g, "")}${stooqKey}`;
    try {
      const csv = await fetchCached<string>(stooq, { as: "text", revalidate: 3600 });
      if (looksLikeHtml(csv)) {
        errors.push("Stooq: answered with a web page instead of prices (it now asks for an API key)");
        return undefined;
      }
      const points = parseStooqCsv(csv);
      if (points.length)
        return {
          provider: "Stooq",
          basis: "unknown" as const,
          fallback: !!errors.length,
          url: `https://stooq.com/q/?s=${stooqSymbol}`,
          points,
        };
      errors.push("Stooq: no rows");
    } catch (e) {
      errors.push(`Stooq: ${(e as Error).message}`);
    }
    return undefined;
  };

  if (stooqKey) {
    const r = await tryStooq();
    if (r) {
      unconfirmed ??= r;
      errors.push("Stooq basis unconfirmed");
    }
  }

  const yahoo = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t.replace(".", "-"))}?range=2y&interval=1d&events=div%2Csplit`;
  try {
    const body = await fetchCached<{
      chart?: {
        result?: { meta?: QuoteMeta; events?: { splits?: Record<string, { date: number }> } }[];
      };
    }>(yahoo, {
      revalidate: 3600,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Footnote research app)",
        Accept: "application/json",
      },
    });
    const result = body.chart?.result?.[0];
    const points = completedDays(parseYahooChart(body), result?.meta);
    if (errors.length)
      console.info("quote fallback", {
        from: errors.map((msg) => msg.split(/[: ]/)[0]),
        to: "Yahoo Finance",
        tradeDate: points.at(-1)?.date,
      });
    if (points.length)
      return {
        provider: "Yahoo Finance",
        fallback: !!errors.length,
        basis: "raw",
        currency: result?.meta?.currency,
        session: parseSession(result?.meta, t.replace(".", "-")),
        splitDates: Object.values(result?.events?.splits ?? {}).map((s) =>
          new Date(s.date * 1000).toISOString().slice(0, 10),
        ),
        url: `https://finance.yahoo.com/quote/${t.replace(".", "-")}/history`,
        points,
      };
    errors.push("Yahoo: no rows");
  } catch (e) {
    errors.push(`Yahoo: ${(e as Error).message}`);
  }

  if (!stooqKey && !unconfirmed) {
    const r = await tryStooq();
    if (r) return r;
  }

  if (errors.length)
    console.warn("quotes unavailable or unconfirmed", {
      providers: errors.map((msg) => msg.split(/[: ]/)[0]),
    });
  return unconfirmed;
}

type QuoteMeta = {
  symbol?: string;
  currency?: string;
  regularMarketPrice?: number;
  regularMarketTime?: number;
  currentTradingPeriod?: { regular?: { start: number; end: number } };
};
export function parseSession(meta: QuoteMeta | undefined, symbol: string, now = Date.now()) {
  const ts = meta?.regularMarketTime,
    price = meta?.regularMarketPrice;
  if (
    !meta ||
    meta.currency !== "USD" ||
    meta.symbol !== symbol ||
    !ts ||
    !Number.isSafeInteger(ts) ||
    !price ||
    !(price > 0) ||
    !Number.isFinite(price) ||
    ts * 1000 > now + 60000 ||
    now - ts * 1000 > 7 * 86400000
  )
    return;
  return {
    price,
    time: new Date(ts * 1000).toISOString(),
    url: "https://finance.yahoo.com/quote/" + symbol + "/",
  };
}
export async function loadSession(ticker: string) {
  const symbol = ticker.replace(".", "-");
  const result = await fetchCached<{ chart?: { result?: { meta?: QuoteMeta }[] } }>(
    "https://query1.finance.yahoo.com/v8/finance/chart/" +
      encodeURIComponent(symbol) +
      "?range=1d&interval=5m",
    {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Footnote research app)",
        Accept: "application/json",
      },
      timeoutMs: 8000,
      revalidate: 60,
    },
  );
  return parseSession(result.chart?.result?.[0]?.meta, symbol);
}
// A daily chart may already contain a partly traded bar. Discard it until
// the exchange's regular session has closed and its final quote arrived.
export function completedDays(points: PricePoint[], meta?: QuoteMeta, now = Date.now()) {
  const regular = meta?.currentTradingPeriod?.regular;
  if (!regular?.end || !Number.isFinite(regular.end) || regular.end <= 0) return points;
  const date = new Date(regular.end * 1000).toISOString().slice(0, 10);
  if (now < regular.end * 1000 || !meta?.regularMarketTime || meta.regularMarketTime < regular.end)
    return points.filter((p) => p.date < date);
  return points;
}
