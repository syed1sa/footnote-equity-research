// Protection for a public deployment: an optional access code and a simple
// per-IP limit, so strangers can't spend the owner's API credits.

import { timingSafeEqual } from "node:crypto";

const hits = new Map<string, number[]>();

/** Compares codes in constant time, so response timing does not leak the code. */
function sameCode(given: string | null, code: string): boolean {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(code);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function checkAccess(req: Request, opts: { requireCode?: boolean } = {}): { ok: true } | { ok: false; status: number; message: string } {
  const code = process.env.ACCESS_CODE;
  if (code && opts.requireCode !== false && !sameCode(req.headers.get("x-access-code"), code)) {
    return { ok: false, status: 401, message: "This deployment needs an access code." };
  }
  const limit = Number(process.env.RATE_LIMIT_PER_HOUR || 20);
  const ip = (req.headers.get("x-forwarded-for") || "local").split(",")[0].trim();
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= limit) {
    return { ok: false, status: 429, message: `Limit of ${limit} reports an hour reached. Try again later.` };
  }
  recent.push(now);
  hits.set(ip, recent);
  return { ok: true };
}
