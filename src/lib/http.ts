import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { shared, redis, secSlot, reserve } from "./coordination";
import { runSignal, runs } from "./runtime";
export class HttpError extends Error {
  constructor(
    public status: number,
    public host: string,
  ) {
    super(`${host} unavailable (${status})`);
  }
}
export interface FetchOpts {
  headers?: Record<string, string>;
  timeoutMs?: number;
  revalidate?: number;
  as?: "json" | "text";
}
const cache = new Map<string, { body: unknown; size: number; until: number }>();
let bytes = 0;
const cap = 48 * 1024 * 1024;
const pending = new Map<string, { promise: Promise<unknown>; controller: AbortController; readers: number }>();
function evict(k: string) {
  bytes -= cache.get(k)?.size ?? 0;
  cache.delete(k);
}
const parse = (data: string, as: FetchOpts["as"]) => (as === "text" ? data : JSON.parse(data));

const compress = promisify(gzip),
  inflate = promisify(gunzip);
async function encodeCache(text: string, size: number) {
  return size < 128000 ? "r" + text : "z" + (await compress(text)).toString("base64");
}
async function readCache(key: string) {
  const value = await redis("GET", key);
  if (typeof value !== "string") return;
  return value.startsWith("z")
    ? (await inflate(Buffer.from(value.slice(1), "base64"), { maxOutputLength: cap })).toString()
    : value.slice(1);
}

async function request(key: string, url: string, opts: FetchOpts, signal: AbortSignal) {
  const host = new URL(url).hostname,
    started = Date.now(),
    ttl = Math.min(3600, opts.revalidate || 600);
  const cacheKey = "footnote:data:v2:" + key;
  const lockKey = cacheKey + ":lock";
  const owner = crypto.randomUUID();
  let locked = false;
  try {
    if (shared()) {
      for (;;) {
        signal.throwIfAborted();
        const cached = await readCache(cacheKey);
        if (typeof cached === "string") return parse(cached, opts.as);
        locked = (await redis("SET", lockKey, owner, "NX", "PX", 45000)) === "OK";
        if (locked) {
          // The previous lease may have finished between GET and SET NX.
          const filled = await readCache(cacheKey);
          if (filled !== undefined) return parse(filled, opts.as);
          break;
        }
        await delay(250, undefined, { signal });
      }
    }
    if (!(await reserve("all-providers", Number(process.env.TOTAL_PROVIDER_REQUESTS_PER_HOUR ?? 1800), 3600000)))
      throw new HttpError(429, host);
    if (!(await reserve("provider:" + host, Number(process.env.PROVIDER_REQUESTS_PER_HOUR ?? 600), 3600000)))
      throw new HttpError(429, host);
    if (/(^|\.)sec\.gov$/.test(host)) await secSlot(signal);
    const res = await fetch(url, { headers: opts.headers, signal, cache: "no-store", redirect: "error" });
    if (!res.ok) throw new HttpError(res.status, host);
    const data = await res.text(),
      size = Buffer.byteLength(data);
    const body = parse(data, opts.as);
    if (size <= cap / 2) {
      if (cache.has(key)) evict(key);
      while (bytes + size > cap || cache.size >= 200) evict(cache.keys().next().value!);
      bytes += size;
      cache.set(key, { body, size, until: Date.now() + ttl * 1000 });
    }
    if (locked && size <= cap) {
      const encoded = await encodeCache(data, size);
      if (Buffer.byteLength(encoded) <= 4_000_000) await redis("SET", cacheKey, encoded, "EX", ttl);
    }
    return body;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(signal.aborted ? 408 : 502, host);
  } finally {
    if (locked)
      await redis(
        "EVAL",
        "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
        1,
        lockKey,
        owner,
      ).catch(() => null);
    console.info("provider", { run: runs.getStore()?.id, host, ms: Date.now() - started });
  }
}
export async function fetchCached<T = unknown>(url: string, opts: FetchOpts = {}): Promise<T> {
  const signal = runSignal();
  signal?.throwIfAborted();
  const key = createHash("sha256")
    .update((opts.as ?? "json") + ":" + url)
    .digest("hex");
  const cached = cache.get(key);
  if (cached && cached.until > Date.now()) return cached.body as T;
  if (cached) evict(key);
  let job = pending.get(key);
  if (!job || job.controller.signal.aborted) {
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? 12000);
    const promise = request(key, url, opts, AbortSignal.any([timeout, controller.signal])).finally(() => {
      if (pending.get(key)?.controller === controller) pending.delete(key);
    });
    job = { promise, controller, readers: 0 };
    pending.set(key, job);
  }
  job.readers++;
  let stop: () => void = () => {};
  try {
    const result = signal
      ? await Promise.race([
          job.promise,
          new Promise<never>((_, reject) => {
            stop = () => reject(signal.reason);
            signal.addEventListener("abort", stop, { once: true });
          }),
        ])
      : await job.promise;
    return result as T;
  } finally {
    signal?.removeEventListener("abort", stop);
    if (--job.readers === 0) job.controller.abort();
  }
}
