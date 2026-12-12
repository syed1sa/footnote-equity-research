import { runResearch, PipelineError } from "@/lib/pipeline";
import { checkAccess } from "@/lib/guard";
import type { PipelineEvent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel allows up to 300 seconds with Fluid compute; a full report usually takes 30 to 90.
export const maxDuration = 300;

/** Streams pipeline events as newline-delimited JSON, ending with the report. */
export async function POST(req: Request) {
  const gate = checkAccess(req);
  if (!gate.ok) return Response.json({ error: gate.message }, { status: gate.status });

  let query = "";
  try {
    query = String((await req.json())?.query ?? "").slice(0, 80);
  } catch {
    /* handled below */
  }
  if (!query.trim()) return Response.json({ error: "Send { query: 'TICKER' }." }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: PipelineEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        await runResearch(query, send);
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
