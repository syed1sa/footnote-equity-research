import { setTimeout as delay } from "node:timers/promises";
import { runSignal } from "./runtime";

type Bucket = { value: string; expires: number };
// Next can bundle routes separately. Share the explicitly single-process store.
const proc = globalThis as typeof globalThis & { footnoteStore?: Map<string, Bucket> };
const local = (proc.footnoteStore ??= new Map<string, Bucket>());
export const shared = () => Boolean(process.env.REDIS_REST_URL && process.env.REDIS_REST_TOKEN);
export async function redis(...args: (string | number)[]) {
  const url = process.env.REDIS_REST_URL!;
  if (!url.startsWith("https://")) throw Error("A secure coordination service is required.");
  const resp = await fetch(url, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
    headers: { Authorization: "Bearer " + process.env.REDIS_REST_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!resp.ok) throw Error("Coordination unavailable");
  const data = await resp.json();
  if (data.error) throw Error("Coordination unavailable");
  return data.result as string | number | null;
}
function active(key: string) {
  const now = Date.now();
  for (const [k, r] of local) if (r.expires <= now) local.delete(k);
  return local.get(key);
}
export async function remember(key: string, value: string, ttlMs: number) {
  if (shared()) return redis("SET", key, value, "PX", ttlMs);
  local.set(key, { value, expires: Date.now() + ttlMs });
}
export async function recall(key: string) {
  return shared() ? await redis("GET", key) : active(key)?.value;
}
export async function forget(key: string) {
  if (shared()) return redis("DEL", key);
  local.delete(key);
}
const reserveScript = `local n=tonumber(redis.call('GET',KEYS[1]) or '0')
if n+tonumber(ARGV[1])>tonumber(ARGV[2]) then return 0 end
local used=redis.call('INCRBY',KEYS[1],ARGV[1])
if used==tonumber(ARGV[1]) then redis.call('PEXPIRE',KEYS[1],ARGV[3]) end
return 1`;
export async function reserve(bucket: string, limit: number, ms: number, cost = 1) {
  const key = "footnote:limit:" + bucket;
  if (![limit, cost, ms].every((x) => Number.isSafeInteger(x) && x > 0)) return false;
  if (shared()) return Number(await redis("EVAL", reserveScript, 1, key, cost, limit, ms)) === 1;
  const old = active(key);
  const value = Number(old?.value ?? 0) + cost;
  if (value > limit) return false;
  local.set(key, { value: String(value), expires: old?.expires ?? Date.now() + ms });
  return true;
}
export async function secSlot(signal = runSignal()) {
  const start = Date.now();
  for (;;) {
    signal?.throwIfAborted();
    // One lease every 140 ms across the entire deployment. No accumulated burst.
    if (await reserve("sec", 1, 140)) return;
    if (Date.now() - start > 20000) throw Error("SEC queue timed out");
    await delay(145, undefined, { signal });
  }
}
