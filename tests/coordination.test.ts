import { it, expect, afterEach, vi } from "vitest";
import { fork } from "node:child_process";
import { resolve } from "node:path";
import Redis from "ioredis-mock";
import { checkAccess, configured } from "@/lib/guard";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("coalesces a large filing across two Node processes and enforces shared dispatch and cost limits", async () => {
  const db = new Redis();
  const requests: { url: string; time: number }[] = [];
  const children = ["one", "two"].map((name) =>
    fork(resolve("tests/fixtures/worker.ts"), [name], {
      execArgv: ["--import", "tsx"],
      silent: true,
      env: {
        ...process.env,
        REDIS_REST_URL: "https://redis.invalid",
        REDIS_REST_TOKEN: "local",
        MODEL_TOKENS_PER_DAY: "1",
        PROVIDER_REQUESTS_PER_HOUR: "9",
        ANTHROPIC_API_KEY: "",
        ANTHROPIC_AUTH_TOKEN: "",
      },
    }),
  );
  type Msg = {
    id: number;
    cmd?: [string, ...(string | number)[]];
    url: string;
    time: number;
    done?: boolean;
    budget: boolean;
    blocked: boolean;
    sizes: number[];
    error?: string;
  };
  try {
    const results = await Promise.all(
      children.map(
        (child) =>
          new Promise<Msg>((resolve, reject) => {
            let stderr = "";
            child.stderr?.on("data", (s) => (stderr += String(s)));
            child.stdout?.resume();
            child.on("error", reject);
            child.on("exit", (code) => reject(Error(stderr || "Worker stopped " + code)));
            child.on("message", async (msg: Msg) => {
              if (msg.done) {
                if (msg.error) reject(Error(msg.error));
                else resolve(msg);
                return;
              }
              if (!msg.cmd) {
                requests.push(msg);
                return;
              }
              try {
                const [op, ...args] = msg.cmd;
                const execute = db[op.toLowerCase() as keyof typeof db] as (
                  ...args: (string | number)[]
                ) => Promise<unknown>;
                const result = await execute.apply(db, args);
                child.send({ id: msg.id, result });
              } catch (e) {
                reject(e);
              }
            });
          }),
      ),
    );
    expect(results.filter((r) => r.budget)).toHaveLength(1);
    expect(results.every((r) => r.blocked)).toBe(true);
    expect(results.flatMap((r) => r.sizes)).toEqual(Array(12).fill(200000));
    expect(requests.filter((r) => r.url.endsWith("/same"))).toHaveLength(1);
    expect(requests).toHaveLength(9);
    const times = requests.map((r) => r.time).sort((a, b) => a - b);
    expect(times.at(-1)! - times[0]).toBeGreaterThanOrEqual(1000);
    expect(Number(await db.get("footnote:limit:provider:data.sec.gov"))).toBe(9);
    expect(await db.keys("*:lock")).toHaveLength(0);
  } finally {
    for (const child of children) if (child.connected) child.kill();
    db.disconnect();
  }
}, 30000);

it("disables unconfigured public access, refuses distributed local mode, and fails closed on coordinator outage", async () => {
  for (const k of [
    "FOOTNOTE_LIVE",
    "REDIS_REST_URL",
    "REDIS_REST_TOKEN",
    "ACCESS_CODE",
    "FOOTNOTE_SINGLE_PROCESS",
  ])
    vi.stubEnv(k, "");
  const req = new Request("https://app.invalid/api/research");
  expect(configured()).toBe(false);
  expect((await checkAccess(req))?.status).toBe(503);
  vi.stubEnv("FOOTNOTE_LIVE", "true");
  vi.stubEnv("ACCESS_CODE", "fixture");
  vi.stubEnv("SEC_USER_AGENT", "test@example.invalid");
  vi.stubEnv("FOOTNOTE_SINGLE_PROCESS", "true");
  vi.stubEnv("VERCEL", "1");
  expect(configured()).toBe(false);
  vi.stubEnv("REDIS_REST_URL", "https://redis.invalid");
  vi.stubEnv("REDIS_REST_TOKEN", "fixture");
  vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
  expect(configured()).toBe(true);
  expect((await checkAccess(req))?.status).toBe(503);
});
it("requires a complete monetary limit and stops a model request above it before dispatch", async () => {
  const transport = vi.fn();
  vi.stubGlobal("fetch", transport);
  vi.stubEnv("MODEL_DAILY_CENTS", "1");
  vi.stubEnv("MODEL_MAX_CENTS_PER_MILLION", "10000");
  vi.stubEnv("MODEL_TOKENS_PER_DAY", "100000");
  vi.stubEnv("REDIS_REST_URL", "");
  const { jsonCall } = await import("@/lib/llm");
  const { z } = await import("zod");
  await expect(jsonCall({ system: "test", user: "test", schema: {}, validate: z.string() })).rejects.toThrow(
    /cost budget/,
  );
  expect(transport).not.toHaveBeenCalled();
});
