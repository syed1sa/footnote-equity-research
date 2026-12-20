import { freeAvailable, gatewayJson } from "./gateway";
import { reserve } from "./coordination";
import { runSignal, runs } from "./runtime";
import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";

// One place for every model call. Models only classify and write; they never
// fetch data or do arithmetic. Output is constrained to a JSON schema and then
// validated again with zod before anything uses it.

export const WRITER_MODEL = process.env.ANTHROPIC_MODEL || "";
export const FAST_MODEL = process.env.ANTHROPIC_FAST_MODEL || WRITER_MODEL;

export function llmAvailable(): boolean {
  return (
    freeAvailable() ||
    Boolean(WRITER_MODEL && (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN))
  );
}

let client: Anthropic | undefined;
function getClient(): Anthropic {
  client ??= new Anthropic({ maxRetries: 0, timeout: 30000 });
  return client;
}

export class LlmError extends Error {}

export interface JsonCallArgs<T> {
  model?: string;
  system: string;
  user: string;
  /** JSON schema the model's output must follow (structured outputs). */
  schema: Record<string, unknown>;
  /** zod schema used to validate the parsed output. */
  validate: z.ZodType<T>;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
}

export interface JsonCallResult<T> {
  data: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export async function jsonCall<T>(args: JsonCallArgs<T>): Promise<JsonCallResult<T>> {
  const model = args.model ?? WRITER_MODEL;
  const signal = runSignal();
  signal?.throwIfAborted();
  const max = args.maxTokens ?? 4000;
  // Reserve a conservative input-byte allowance and the entire output budget
  // before dispatch. Even failed calls consume their reservation.
  const cost = Buffer.byteLength(args.user + args.system + JSON.stringify(args.schema)) + 2048 + max;
  if (!(await reserve("model-tokens", Number(process.env.MODEL_TOKENS_PER_DAY ?? 100000), 86400000, cost)))
    throw new LlmError("Model budget unavailable.");
  // Optionally reserve a worst-case monetary allowance across both model IDs.
  // Price is configurable because it depends on the deployment's contract.
  const cap = process.env.MODEL_DAILY_CENTS,
    price = process.env.MODEL_MAX_CENTS_PER_MILLION;
  if (cap || price) {
    const cents = Math.ceil((cost * Number(price)) / 1_000_000);
    if (!(await reserve("model-cents", Number(cap), 86400000, cents)))
      throw new LlmError("Model cost budget unavailable.");
  }
  const started = Date.now();
  try {
    if (freeAvailable()) return await gatewayJson(args, max);
    const stream = getClient().beta.messages.stream(
      {
        model,
        max_tokens: max,
        system: args.system,
        messages: [{ role: "user", content: args.user }],
        output_config: {
          effort: args.effort ?? "medium",
          format: { type: "json_schema", schema: args.schema },
        },
      },
      { signal },
    );
    const msg = await stream.finalMessage();
    console.info("model", {
      run: runs.getStore()?.id,
      ms: Date.now() - started,
      input: msg.usage.input_tokens,
      output: msg.usage.output_tokens,
    });
    if (msg.stop_reason === "refusal") throw new LlmError("The model declined this request.");
    if (msg.stop_reason === "max_tokens") throw new LlmError("The model ran out of room before finishing.");
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new LlmError("The model returned text that is not valid JSON.");
    }
    const check = args.validate.safeParse(parsed);
    if (!check.success)
      throw new LlmError(`The model's JSON did not match the schema: ${check.error.message.slice(0, 300)}`);
    return {
      data: check.data,
      model: msg.model,
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
    };
  } catch (e) {
    if (e instanceof LlmError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new LlmError("The Anthropic API key was rejected.");
    if (e instanceof Anthropic.RateLimitError)
      throw new LlmError("The Anthropic API rate limit was reached. Try again shortly.");
    if (e instanceof Anthropic.APIError) throw new LlmError(`Anthropic API error ${e.status}: ${e.message}`);
    throw e;
  }
}
