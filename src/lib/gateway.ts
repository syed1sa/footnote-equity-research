import type { JsonCallArgs, JsonCallResult } from "./llm";
import { runs, runSignal } from "./runtime";

export const freeModel = "nvidia/nemotron-3.5-lightning-free";
const endpoint = "https://ai-gateway.vercel.sh/v1";

export function freeAvailable() {
  return process.env.FOOTNOTE_FREE_AI === "true" && !!runs.getStore()?.oidc;
}

export async function gatewayJson<T>(args: JsonCallArgs<T>, max: number): Promise<JsonCallResult<T>> {
  const token = runs.getStore()?.oidc;
  if (!freeAvailable() || !token) throw Error("Free AI unavailable");
  const signal = AbortSignal.any([AbortSignal.timeout(30000), ...(runSignal() ? [runSignal()!] : [])]);
  // Recheck the zero-cost model listing on every request. No key, paid
  // model, or alternate provider credential is selected on failure.
  function unavailable(stage: string, status?: number, reason?: string): never {
    // Only log status and allowlisted categories. Gateway payloads can
    // contain request data or credentials and should remain private.
    console.warn("Footnote AI unavailable", { stage, status, reason, run: runs.getStore()?.id });
    throw Error(stage === "pricing" ? "Free tier unavailable" : "AI service unavailable");
  }
  const catalog = await fetch(endpoint + "/models", { signal, redirect: "error", cache: "no-store" });
  if (!catalog.ok) unavailable("catalog", catalog.status);
  const data = (await catalog.json()) as {
    data: { id: string; pricing?: { input?: string; output?: string } }[];
  };
  const pricing = data.data.find((x) => x.id === freeModel)?.pricing;
  if (!pricing || pricing.input !== "0" || pricing.output !== "0") unavailable("pricing");
  const response = await fetch(endpoint + "/chat/completions", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: freeModel,
      max_tokens: max,
      temperature: 0,
      reasoning_effort: "none",
      messages: [
        { role: "system", content: args.system + " Return only a JSON object matching the provided schema." },
        { role: "user", content: args.user },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "footnote", schema: args.schema, strict: true },
      },
    }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const category = String(data?.error?.type || data?.error?.code || "");
    unavailable("completion", response.status, /^[a-z_]{3,48}$/.test(category) ? category : undefined);
  }
  const answer = await response.json(),
    choice = answer.choices?.[0];
  if (choice?.finish_reason !== "stop" || typeof choice.message?.content !== "string")
    unavailable(
      "incomplete",
      response.status,
      ["length", "content_filter", "error"].includes(choice?.finish_reason)
        ? choice.finish_reason
        : undefined,
    );
  const result = args.validate.safeParse(JSON.parse(choice.message.content));
  if (!result.success) unavailable("schema");
  const parsed = result.data;
  const inputTokens = Number(answer.usage?.prompt_tokens ?? 0),
    outputTokens = Number(answer.usage?.completion_tokens ?? 0);
  console.info("model", {
    run: runs.getStore()?.id,
    model: freeModel,
    input: inputTokens,
    output: outputTokens,
  });
  return { data: parsed, model: freeModel, inputTokens, outputTokens };
}
