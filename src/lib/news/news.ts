import { setTimeout as delay } from "node:timers/promises";
import { runSignal } from "../runtime";
import { fetchCached, HttpError } from "../http";
import type { NewsItem } from "../types";

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, "")
    .trim();

const tag = (block: string, name: string) => {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]) : "";
};

/** Parses an RSS 2.0 feed (Google News format) into news items. */
export function parseRss(xml: string, max = 25): Omit<NewsItem, "id">[] {
  const items: Omit<NewsItem, "id">[] = [];
  const blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
  for (const b of blocks.slice(0, max)) {
    let title = tag(b, "title");
    const publisher = tag(b, "source") || "Unknown";
    // Google News appends " - Publisher" to titles.
    if (publisher && title.endsWith(` - ${publisher}`)) title = title.slice(0, -(publisher.length + 3));
    const pub = tag(b, "pubDate");
    const d = pub ? new Date(pub) : undefined;
    items.push({
      title,
      url: tag(b, "link"),
      publisher,
      published: d && !Number.isNaN(d.getTime()) ? d.toISOString() : "",
    });
  }
  return items.filter((i) => i.title && i.url);
}

export function parseFinnhub(
  rows: { headline: string; url: string; source: string; datetime: number; summary?: string }[],
) {
  return rows
    .filter((r) => r.headline && r.url)
    .map((r) => ({
      title: r.headline,
      url: r.url,
      publisher: r.source || "Unknown",
      published: new Date(r.datetime * 1000).toISOString(),
      summary: r.summary || undefined,
    }));
}

/** Drops near-duplicate headlines (same story from several outlets). */
export function dedupeNews<T extends { title: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, "")
      .split(" ")
      .filter((w) => w.length > 3)
      .slice(0, 8)
      .join(" ");
  return items.filter((i) => {
    const k = norm(i.title);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export interface NewsResult {
  provider: string;
  items: Omit<NewsItem, "id">[];
}

export async function loadNews(ticker: string, companyName: string): Promise<NewsResult | undefined> {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

  if (process.env.FINNHUB_API_KEY) {
    try {
      const rows = await fetchCached<Parameters<typeof parseFinnhub>[0]>(
        `https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(ticker)}&from=${from}&to=${to}&token=${process.env.FINNHUB_API_KEY}`,
        { revalidate: 1800 },
      );
      const items = dedupeNews(parseFinnhub(rows)).slice(0, 25);
      if (items.length) return { provider: "Finnhub", items };
    } catch (e) {
      console.warn(`[news] Finnhub failed: ${(e as Error).message}`);
    }
  }

  // Google News RSS needs no key. Search on the company name plus the ticker.
  const shortName = companyName
    .replace(/\b(inc|corp|corporation|co|ltd|plc|holdings|group|the)\b\.?/gi, "")
    .replace(/[,/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const searches = [`"${shortName}" OR ${ticker} stock when:30d`, `"${shortName}" stock when:30d`];
  for (let attempt = 0; attempt < 2; attempt++) {
    const signal = runSignal();
    if (signal?.aborted) return;
    if (attempt > 0) await delay(600, undefined, { signal });
    const q = encodeURIComponent(searches[attempt]);
    try {
      const xml = await fetchCached<string>(
        `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`,
        {
          as: "text",
          revalidate: 1800,
        },
      );
      const items = dedupeNews(parseRss(xml, 40)).slice(0, 25);
      if (items.length) return { provider: "Google News", items };
    } catch (e) {
      if (signal?.aborted || !(e instanceof HttpError) || (e.status < 500 && e.status !== 408)) break;
      // Retry transport failures once. Respect explicit refusals and quotas.
      searches[1] = searches[0];
    }
  }
  // The ticker feed is independent of the text search. It also includes
  // unrelated syndicated stories, so require an issuer or symbol match.
  if (runSignal()?.aborted) return;
  try {
    const symbol = encodeURIComponent(ticker.toUpperCase().replace(".", "-"));
    const xml = await fetchCached<string>(
      `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${symbol}&region=US&lang=en-US`,
      { as: "text", revalidate: 1800, timeoutMs: 9000 },
    );
    const words = (v: string) =>
      v
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
    const name = words(shortName).find(
      (w) =>
        w.length >= 4 &&
        ![
          "international",
          "financial",
          "capital",
          "global",
          "american",
          "united",
          "limited",
          "companies",
        ].includes(w),
    );
    const items = dedupeNews(parseRss(xml, 40))
      .filter((x) => {
        const terms = words(x.title);
        const age = Date.now() - Date.parse(x.published);
        return (
          /^https:\/\//.test(x.url) &&
          age >= 0 &&
          age <= 30 * 86400000 &&
          ((name && terms.includes(name)) || (ticker.length >= 3 && terms.includes(ticker.toLowerCase())))
        );
      })
      .map((x) => (x.publisher === "Unknown" ? { ...x, publisher: "Yahoo Finance feed" } : x));
    if (items.length) return { provider: "Yahoo Finance", items: items.slice(0, 25) };
  } catch {
    // A news outage must not interrupt filings or financial analysis.
  }
  return undefined;
}
