import { llmAvailable, WRITER_MODEL, FAST_MODEL } from "@/lib/llm";

export const dynamic = "force-dynamic";

/** Says which optional services are configured. Never returns the values. */
export async function GET() {
  return Response.json({
    aiWriter: llmAvailable(),
    writerModel: llmAvailable() ? WRITER_MODEL : null,
    fastModel: llmAvailable() ? FAST_MODEL : null,
    secUserAgent: Boolean(process.env.SEC_USER_AGENT),
    prices: process.env.TIINGO_API_KEY
      ? "Tiingo"
      : process.env.FMP_API_KEY
        ? "Financial Modeling Prep"
        : process.env.STOOQ_API_KEY
          ? "Stooq (key)"
          : "Yahoo Finance chart feed (no key, unofficial); add TIINGO_API_KEY for dependable prices",
    news: process.env.FINNHUB_API_KEY ? "Finnhub" : "Google News RSS (no key)",
    accessCode: Boolean(process.env.ACCESS_CODE),
  });
}
