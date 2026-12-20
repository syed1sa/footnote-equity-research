import { setTimeout as delay } from "node:timers/promises";
import { runSignal } from "./runtime";

type Bucket = { value: string; expires: number };
// Next can bundle routes separately. Share the explicitly single-process store.
const proc = globalThis as typeof globalThis & { footnoteStore?: Map<string, Bucket> };
const local = (proc.footnoteStore ??= new Map<string, Bucket>());
function databaseSelected() {
  return Boolean(
    process.env.FOOTNOTE_SUPABASE_URL ||
    process.env.FOOTNOTE_SUPABASE_KEY ||
    process.env.FOOTNOTE_COORDINATOR_TOKEN,
  );
}
function redisSelected() {
  return Boolean(process.env.REDIS_REST_URL || process.env.REDIS_REST_TOKEN);
}
export const shared = () => databaseSelected() || redisSelected();
export function sharedReady() {
  if (databaseSelected())
    return (
      !redisSelected() &&
      /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(process.env.FOOTNOTE_SUPABASE_URL ?? "") &&
      !!process.env.FOOTNOTE_SUPABASE_KEY?.trim() &&
      !!process.env.FOOTNOTE_COORDINATOR_TOKEN?.trim()
    );
  return !!process.env.REDIS_REST_URL?.startsWith("https://") && !!process.env.REDIS_REST_TOKEN?.trim();
}
async function coordinate(
  op: "read" | "write" | "delete" | "reserve" | "acquire" | "release",
  bucket: string,
  params: { payload?: string; lifetime?: number; amount?: number; ceiling_value?: number } = {},
) {
  if (!sharedReady()) throw Error("Incomplete shared storage configuration");
  const response = await fetch(process.env.FOOTNOTE_SUPABASE_URL + "/rest/v1/rpc/footnote_coordinate", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5500),
    headers: {
      apikey: process.env.FOOTNOTE_SUPABASE_KEY!,
      "x-footnote-token": process.env.FOOTNOTE_COORDINATOR_TOKEN!,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ op, bucket, ...params }),
  });
  if (!response.ok) throw Error("Coordination unavailable");
  const data = await response.json();
  if (
    op === "read" ? typeof data?.value !== "string" && data?.value !== null : typeof data?.value !== "boolean"
  )
    throw Error("Invalid coordinator response");
  return data.value as string | null | boolean;
}
async function redis(...args: (string | number)[]) {
  const url = process.env.REDIS_REST_URL!;
  if (!sharedReady()) throw Error("A secure coordination service is required.");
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
  if (databaseSelected()) {
    const stored = await coordinate("write", key, { payload: value, lifetime: ttlMs });
    if (!stored && !key.startsWith("footnote:data:")) throw Error("Could not save shared record");
    return;
  }
  if (shared()) return redis("SET", key, value, "PX", ttlMs);
  local.set(key, { value, expires: Date.now() + ttlMs });
}
export async function recall(key: string) {
  if (databaseSelected()) return coordinate("read", key);
  return shared() ? await redis("GET", key) : active(key)?.value;
}
export async function forget(key: string) {
  if (databaseSelected()) return coordinate("delete", key);
  if (shared()) return redis("DEL", key);
  local.delete(key);
}
export async function acquire(key: string, owner: string, ttlMs: number) {
  if (databaseSelected())
    return (await coordinate("acquire", key, { payload: owner, lifetime: ttlMs })) === true;
  return (await redis("SET", key, owner, "NX", "PX", ttlMs)) === "OK";
}
export async function release(key: string, owner: string) {
  if (databaseSelected()) return coordinate("release", key, { payload: owner });
  return redis(
    "EVAL",
    "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
    1,
    key,
    owner,
  );
}
const reserveScript = `local n=tonumber(redis.call('GET',KEYS[1]) or '0')
if n+tonumber(ARGV[1])>tonumber(ARGV[2]) then return 0 end
local used=redis.call('INCRBY',KEYS[1],ARGV[1])
if used==tonumber(ARGV[1]) then redis.call('PEXPIRE',KEYS[1],ARGV[3]) end
return 1`;
export async function reserve(bucket: string, limit: number, ms: number, cost = 1) {
  const key = "footnote:limit:" + bucket;
  if (![limit, cost, ms].every((x) => Number.isSafeInteger(x) && x > 0)) return false;
  if (databaseSelected())
    return (await coordinate("reserve", key, { amount: cost, ceiling_value: limit, lifetime: ms })) === true;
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
