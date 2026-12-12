import { runLiveChecks } from "@/lib/evals/live";
import { checkAccess } from "@/lib/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  const gate = checkAccess(req);
  if (!gate.ok) return Response.json({ error: gate.message }, { status: gate.status });
  try {
    return Response.json(await runLiveChecks());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
