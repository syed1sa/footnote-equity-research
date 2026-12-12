import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";

// One place for every model call. Models only classify and write; they never
// fetch data or do arithmetic. Output is constrained to a JSON schema and then
// validated again with zod before anything uses it.

export const WRITER_MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
export const FAST_MODEL = process.env.ANTHROPIC_FAST_MODEL || "claude-sonnet-5-5";

export function llmAvailable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

let client: Anthropic | undefined;
function getClient(): Anthropic {
  client ??= new Anthropic();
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
  try {
    const stream = getClient().beta.messages.stream({
      model,
      max_tokens: args.maxTokens ?? 16_000,
      betas: ["server-side-fallback-2026-07-01"],
      // If a safety classifier declines, the API retries on Anthropic's recommended fallback model.
      fallbacks: "default",
      system: args.system,
      messages: [{ role: "user", content: args.user }],
      output_config: {
        effort: args.effort ?? "medium",
        format: { type: "json_schema", schema: args.schema },
      },
    });
    const msg = await stream.finalMessage();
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
    if (!check.success) throw new LlmError(`The model's JSON did not match the schema: ${check.error.message.slice(0, 300)}`);
    return {
      data: check.data,
      model: msg.model,
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
    };
  } catch (e) {
    if (e instanceof LlmError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new LlmError("The Anthropic API key was rejected.");
    if (e instanceof Anthropic.RateLimitError) throw new LlmError("The Anthropic API rate limit was reached. Try again shortly.");
    if (e instanceof Anthropic.APIError) throw new LlmError(`Anthropic API error ${e.status}: ${e.message}`);
    throw e;
  }
}
