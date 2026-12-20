import { configured } from "@/lib/guard";
export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({ live: configured() });
}
