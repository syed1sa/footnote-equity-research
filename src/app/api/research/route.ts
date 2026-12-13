import { runResearch, PipelineError } from "@/lib/pipeline";
import { checkAccess } from "@/lib/guard";
import type { PipelineEvent } from "@/lib/types";
import { demoSources, DEMO_PEERS } from "@/lib/evals/fixtures";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel allows up to 300 seconds with Fluid compute; a full report usually takes 30 to 90.
export const maxDuration = 300;

/** Streams pipeline events as newline-delimited JSON, ending with the report. */
export async function POST(req: Request) {
  let query = "";
  let demo = false;
  try {
    const body = await req.json();
    query = String(body?.query ?? "").slice(0, 80);
    demo = body?.demo === true;
  } catch {
    /* handled below */
  }
  // The demo uses built-in data and no AI key, so it needs no access code.
  const gate = checkAccess(req, { requireCode: !demo });
  if (!gate.ok) return Response.json({ error: gate.message }, { status: gate.status });
  if (!demo && !query.trim()) return Response.json({ error: "Send { query: 'TICKER' }." }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: PipelineEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        if (demo) await runResearch("ACME", send, { sources: demoSources(), useLlm: false, peerTickers: DEMO_PEERS, paceMs: 500 });
        else await runResearch(query, send);
      } catch (e) {
        const message = e instanceof PipelineError ? e.message : `Something went wrong: ${(e as Error).message}`;
        send({ type: "error", message });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
