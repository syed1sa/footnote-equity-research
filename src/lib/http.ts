// Small fetch helper: timeouts, a short in-memory cache, and clear errors.

type CacheEntry = { at: number; body: unknown };
const memo = new Map<string, CacheEntry>();
const MEMO_MS = 10 * 60 * 1000;

export class HttpError extends Error {
  constructor(public status: number, public url: string, message?: string) {
    super(message ?? `HTTP ${status} for ${url}`);
  }
}

export interface FetchOpts {
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Seconds Next.js may cache the response on the server. */
  revalidate?: number;
  as?: "json" | "text";
}

// The SEC allows 10 requests a second per client. Space SEC requests out so
// a report with several peers never trips the limit.
let secNext = 0;
async function secSlot() {
  const now = Date.now();
  const wait = Math.max(0, secNext - now);
  secNext = Math.max(now, secNext) + 125;
  if (wait) await new Promise((r) => setTimeout(r, wait));
}

export async function fetchCached<T = unknown>(url: string, opts: FetchOpts = {}): Promise<T> {
  const as = opts.as ?? "json";
  const key = `${as}:${url}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.body as T;
  if (/(^|\.)sec\.gov$/.test(new URL(url).host)) await secSlot();

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
  try {
    const res = await fetch(url, {
      headers: opts.headers,
      signal: ctrl.signal,
      // Next.js data cache (ignored outside Next). 0 skips it, for files over its 2 MB limit.
      ...(opts.revalidate === 0 ? { cache: "no-store" } : { next: { revalidate: opts.revalidate ?? 3600 } }),
    } as RequestInit);
    if (!res.ok) throw new HttpError(res.status, url);
    const body = as === "json" ? await res.json() : await res.text();
    memo.set(key, { at: Date.now(), body });
    if (memo.size > 500) memo.delete(memo.keys().next().value as string);
    return body as T;
  } catch (e) {
    const host = new URL(url).host;
    if ((e as Error).name === "AbortError") throw new HttpError(408, url, `Timed out reaching ${host}`);
    if (e instanceof HttpError) throw new HttpError(e.status, url, `${host} answered HTTP ${e.status}`);
    throw new HttpError(0, url, `Could not reach ${host} (${(e as Error).message})`);
  } finally {
    clearTimeout(timer);
  }
}
