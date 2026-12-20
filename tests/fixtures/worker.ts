import { fetchCached } from "../../src/lib/http";
import { reserve } from "../../src/lib/coordination";
import { jsonCall } from "../../src/lib/llm";
import { z } from "zod";

let sequence = 0;
const pending = new Map<number, (v: Response) => void>();
type ResponseMessage = { id: number; result: unknown };
process.on("message", ({ id, result }: ResponseMessage) => {
  pending.get(id)?.(Response.json({ result }));
  pending.delete(id);
});
// Pass commands to the test's shared Redis simulator. No network requests.
globalThis.fetch = async (input, init) => {
  const id = ++sequence;
  if (input === "https://redis.invalid") {
    const promise = new Promise<Response>((resolve) => pending.set(id, resolve));
    process.send!({ id, cmd: JSON.parse(String(init?.body)) });
    return promise;
  }
  if (String(input).startsWith("https://data.sec.gov/")) {
    process.send!({ url: input, time: Date.now() });
    return Response.json({ document: "x".repeat(200000) });
  }
  throw Error("Unexpected upstream call");
};
const name = process.argv[2];
const get = (document: string) => fetchCached<{ document: string }>("https://data.sec.gov/" + document);
try {
  const shared = await Promise.all([get("same"), get("same")]);
  const budget = await reserve("simulated-model", 100, 60000, 75);
  const reads = await Promise.all([0, 1, 2, 3].map((i) => get(name + i)));
  let blocked = false;
  try {
    await jsonCall({ user: "sample", system: "sample", schema: {}, validate: z.string() });
  } catch (err) {
    blocked = String(err).includes("budget unavailable");
  }
  process.send!({ done: true, budget, blocked, sizes: [...shared, ...reads].map((r) => r.document.length) });
} catch (err) {
  process.send!({ done: true, error: String(err) });
}
process.disconnect?.();
