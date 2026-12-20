import { randomBytes, timingSafeEqual } from "node:crypto";
import { shared, recall, remember, forget, reserve } from "./coordination";

export function configured() {
  return (
    process.env.FOOTNOTE_LIVE === "true" &&
    !!process.env.ACCESS_CODE?.trim() &&
    !!process.env.SEC_USER_AGENT?.match(/\S+@\S+\.\S+/) &&
    (shared()
      ? process.env.REDIS_REST_URL!.startsWith("https://")
      : !process.env.REDIS_REST_URL &&
        !process.env.REDIS_REST_TOKEN &&
        process.env.FOOTNOTE_SINGLE_PROCESS === "true" &&
        !process.env.VERCEL)
  );
}
export const sessionCookie = "footnote_session";
export const ttl = 3600;
const token = (req: Request) =>
  req.headers.get("cookie")?.match(/(?:^|;\s*)footnote_session=([a-f0-9]{64})(?:;|$)/)?.[1];
const key = (id: string) => "footnote:session:" + id;
export async function login(code: unknown) {
  const expected = Buffer.from(process.env.ACCESS_CODE ?? "");
  if (!configured() || typeof code !== "string" || code.length > 500) return;
  const input = Buffer.from(code);
  if (input.length !== expected.length || !timingSafeEqual(input, expected)) return;
  const id = randomBytes(32).toString("hex");
  await remember(key(id), "research", ttl * 1000);
  return id;
}
export async function logout(req: Request) {
  const id = token(req);
  if (id) await forget(key(id));
}
export async function authenticated(req: Request) {
  const id = token(req);
  return configured() && !!id && (await recall(key(id))) === "research";
}
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  // Next may normalize loopback addresses in the internal URL. A proxy
  // deployment can instead pin its public origin explicitly.
  if (process.env.FOOTNOTE_ORIGIN) return origin === process.env.FOOTNOTE_ORIGIN;
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? url.host;
  return origin === url.protocol + "//" + host;
}
export async function checkAccess(req: Request, kind: "demo" | "search" | "session" | "report" = "report") {
  if (!sameOrigin(req)) return Response.json({ error: "Open Footnote directly." }, { status: 403 });
  if (kind !== "demo" && !configured())
    return Response.json(
      { error: "Live access is disabled. Use the fictional demo or open a saved report." },
      { status: 503 },
    );
  try {
    const client =
      process.env.TRUST_PROXY === "true"
        ? (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim().slice(0, 64)
        : "local";
    const limit =
      kind === "report"
        ? Number(process.env.RATE_LIMIT_PER_HOUR ?? 20)
        : kind === "session"
          ? 12
          : kind === "demo"
            ? 120
            : 240;
    if (!(await reserve(kind + ":" + client, limit, 3600000)))
      return Response.json({ error: "Request limit reached. Try again later." }, { status: 429 });
    if (["report", "search"].includes(kind) && !(await authenticated(req)))
      return Response.json({ error: "Sign in for live access." }, { status: 401 });
    return null;
  } catch {
    return Response.json({ error: "Live access is temporarily unavailable." }, { status: 503 });
  }
}
