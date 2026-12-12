import { loadTickers, searchTickers } from "@/lib/sec/edgar";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  if (q.trim().length < 1) return Response.json({ results: [] });
  try {
    const results = searchTickers(await loadTickers(), q).map((e) => ({ ticker: e.ticker, name: e.name, exchange: e.exchange }));
    return Response.json({ results }, { headers: { "Cache-Control": "public, max-age=3600" } });
  } catch (e) {
    return Response.json({ results: [], error: (e as Error).message }, { status: 502 });
  }
}
