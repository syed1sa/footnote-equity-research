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
  const catalog = await fetch(endpoint + "/models", { signal, redirect: "error", cache: "no-store" });
  if (!catalog.ok) throw Error("Unavailable model listing");
  const data = (await catalog.json()) as {
    data: { id: string; pricing?: { input?: string; output?: string } }[];
  };
  const pricing = data.data.find((x) => x.id === freeModel)?.pricing;
  if (!pricing || pricing.input !== "0" || pricing.output !== "0") throw Error("Free tier unavailable");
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
  if (!response.ok) throw Error("AI service unavailable");
  const answer = await response.json(),
    choice = answer.choices?.[0];
  if (choice?.finish_reason !== "stop" || typeof choice.message?.content !== "string")
    throw Error("Incomplete response");
  const parsed = args.validate.parse(JSON.parse(choice.message.content));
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
