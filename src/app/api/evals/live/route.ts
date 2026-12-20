import { runs } from "@/lib/runtime";
import { runLiveChecks } from "@/lib/evals/live";
import { checkEvaluationAccess } from "@/lib/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  const gate = await checkEvaluationAccess(req);
  if (gate) return gate;
  try {
    return Response.json(
      await runs.run(
        { signal: AbortSignal.any([req.signal, AbortSignal.timeout(105000)]), id: crypto.randomUUID() },
        () => runLiveChecks(),
      ),
    );
  } catch {
    return Response.json({ error: "Checks unavailable. Retry later." }, { status: 502 });
  }
}
