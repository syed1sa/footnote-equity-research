import { checkAccess } from "@/lib/guard";
import { loadTickers, searchTickers } from "@/lib/sec/edgar";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const gate = await checkAccess(req, "search");
  if (gate) return gate;
  const q = new URL(req.url).searchParams.get("q") ?? "";
  if (q.trim().length < 1) return Response.json({ results: [] });
  try {
    const results = searchTickers(await loadTickers(), q).map((e) => ({
      ticker: e.ticker,
      cik: e.cik,
      name: e.name,
      exchange: e.exchange,
    }));
    return Response.json({ results }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ results: [], error: "Company search unavailable." }, { status: 502 });
  }
}
