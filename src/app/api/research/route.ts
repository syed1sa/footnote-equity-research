import { runResearch, PipelineError } from "@/lib/pipeline";
import { checkAccess } from "@/lib/guard";
import { runs } from "@/lib/runtime";
import type { PipelineEvent } from "@/lib/types";
import { demoSources, DEMO_PEERS } from "@/lib/evals/fixtures";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function POST(req: Request) {
  const payload = await req.json().catch(() => null);
  const demo = payload?.demo === true,
    query = String(payload?.query ?? "").trim();
  const inputError =
    !demo && !/^[A-Za-z0-9.-]{1,12}$/.test(query)
      ? Response.json({ error: "Select an exact ticker." }, { status: 400 })
      : undefined;
  const gate = await checkAccess(req, demo ? "demo" : "report", inputError);
  if (gate) return gate;
  const free =
    !demo &&
    payload?.ai === true &&
    process.env.FOOTNOTE_FREE_AI === "true" &&
    process.env.VERCEL_ENV === "production";
  const oidc = free ? req.headers.get("x-vercel-oidc-token") || process.env.VERCEL_OIDC_TOKEN : undefined;
  const id = crypto.randomUUID(),
    controller = new AbortController();
  const signal = AbortSignal.any([req.signal, controller.signal, AbortSignal.timeout(245000)]);
  const encoder = new TextEncoder();
  let terminal = false;
  const stream = new ReadableStream({
    start(out) {
      const send = (e: PipelineEvent) => {
        if (terminal) return;
        out.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        if (e.type === "result" || e.type === "error") {
          terminal = true;
          out.close();
        }
      };
      signal.addEventListener(
        "abort",
        () => send({ type: "error", message: "The run was interrupted or timed out. Try again." }),
        { once: true },
      );
      void runs.run({ signal, id, oidc }, async () => {
        try {
          if (demo)
            await runResearch("ACME", send, {
              sources: demoSources(0.22),
              peerTickers: DEMO_PEERS,
              useLlm: false,
            });
          else
            await runResearch(query, send, {
              useLlm: process.env.FOOTNOTE_FREE_AI === "true" ? Boolean(oidc) : undefined,
              requestedAI: free,
            });
        } catch (e) {
          send({
            type: "error",
            message:
              e instanceof PipelineError
                ? e.message
                : "Research could not finish. Check provider availability and retry.",
          });
        } finally {
          if (!terminal) send({ type: "error", message: "Incomplete research response." });
          controller.abort();
        }
      });
    },
    cancel() {
      terminal = true;
      controller.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Run-Id": id,
    },
  });
}
