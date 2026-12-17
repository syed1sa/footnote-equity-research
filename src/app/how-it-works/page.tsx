import Link from "next/link";

export const metadata = { title: "How it works · Footnote" };

const Box = ({ title, children, tone = "plain" }: { title: string; children: React.ReactNode; tone?: "plain" | "ai" | "code" }) => (
  <div
    className={`rounded-lg border px-4 py-3 text-sm ${
      tone === "ai" ? "border-violet-200 bg-violet-50" : tone === "code" ? "border-emerald-200 bg-emerald-50" : "border-ink-300 bg-white"
    }`}
  >
    <p className="font-semibold">{title}</p>
    <p className="mt-0.5 text-xs leading-relaxed text-ink-700">{children}</p>
  </div>
);

const Arrow = () => <div className="mx-auto h-5 w-px bg-ink-300" />;

export default function HowItWorks() {
  return (
    <div className="mx-auto max-w-5xl px-5 py-12">
      <p className="label">Architecture</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">How a report is made</h1>
      <p className="mt-3 max-w-3xl leading-relaxed text-ink-700">
        The design rule is simple: models are good at reading and writing, code is good at arithmetic and checking. So
        the data is fetched by code, every number goes into a ledger with its source, the ratios are computed by tested
        code, the model writes only from the ledger, and code checks what the model wrote.
      </p>

      <div className="card mt-8 p-6">
        <div className="mb-4 flex flex-wrap gap-3 text-xs">
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5">Deterministic code</span>
          <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5">Language model</span>
          <span className="rounded-full border border-ink-300 bg-white px-2 py-0.5">External data</span>
        </div>
        <Box title="1. Resolver" tone="code">Ticker or name → SEC company (CIK), industry code, filing history.</Box>
        <Arrow />
        <div className="grid gap-3 sm:grid-cols-3">
          <Box title="2. Filings agent" tone="code">SEC XBRL company facts → annual and quarterly statements, with restatements and renamed concepts handled.</Box>
          <Box title="3. Market agent" tone="code">Two years of daily closing prices from Tiingo, FMP or Stooq, else Yahoo Finance's public chart feed.</Box>
          <Box title="4. News agent" tone="ai">Last 30 days of headlines; a fast model rates relevance, sentiment and materiality.</Box>
        </div>
        <Arrow />
        <div className="grid gap-3 sm:grid-cols-2">
          <Box title="5. Financials agent" tone="code">Margins, growth, returns, liquidity, leverage, market cap, P/E, P/S, FCF yield, volatility, drawdown, enterprise value, a reverse DCF, the Piotroski F-score and the accruals ratio.</Box>
          <Box title="6. Peers agent" tone="ai">Curated peer groups, or the model suggests peers; each is verified against SEC records and gets the same metrics.</Box>
        </div>
        <Arrow />
        <div className="rounded-lg border-2 border-dashed border-ink-300 px-4 py-3 text-center text-sm">
          <p className="font-semibold">Fact ledger</p>
          <p className="text-xs text-ink-700">Every number gets an id (F1, F2…), a value, a period and a source: filing, accession number and XBRL concept, or the formula and the ids it was computed from.</p>
        </div>
        <Arrow />
        <div className="grid gap-3 sm:grid-cols-2">
          <Box title="7. Writer agent" tone="ai">Sees only the numbered ledger. Must cite an id after every figure and copy figures exactly. Output is constrained to a JSON schema.</Box>
          <Box title="8. Fact-checker" tone="code">Parses every number in the draft and matches it to the cited fact, allowing only for rounding. Errors go back to the writer for one revision.</Box>
        </div>
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <section className="card p-6">
          <h2 className="font-semibold">Why the checker is code, not another model</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-700">
            A second model can miss the same mistake as the first. A parser cannot be talked out of a wrong number. The
            checker reads figures like $130.5B, 55.3% and 45.2x, converts them to base units and compares them with the
            ledger value at the precision shown. A figure that matches a fact the sentence does not cite is flagged as a
            misattribution. The <Link href="/evals" className="text-accent-600 hover:underline">accuracy page</Link> shows it
            catching every planted error in the test note.
          </p>
        </section>
        <section className="card p-6">
          <h2 className="font-semibold">Reading SEC XBRL correctly</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-700">
            <li>A 10-K repeats earlier years as comparatives; the latest-filed value wins, so restatements are picked up.</li>
            <li>Companies switch concepts (for example SalesRevenueNet to RevenueFromContractWithCustomer…); the concept is chosen per year.</li>
            <li>Annual flows need a period of about a year; a fourth-quarter figure inside a 10-K is not mistaken for the year.</li>
            <li>Q4 is derived as the year minus nine months; trailing twelve months need four consecutive quarters.</li>
            <li>52/53-week years ending in early January are labelled with the prior year.</li>
          </ul>
        </section>
        <section className="card p-6">
          <h2 className="font-semibold">Data sources</h2>
          <table className="mt-2 w-full text-sm">
            <tbody className="divide-y divide-ink-100">
              {[
                ["Financial statements", "SEC EDGAR XBRL API", "Free, no key"],
                ["Company and filings", "SEC EDGAR submissions", "Free, no key"],
                ["Daily prices", "Tiingo, FMP or Stooq with a key, else Yahoo chart feed", "Free Tiingo key recommended"],
                ["News", "Finnhub, else Google News RSS", "Free key optional"],
                ["Writing and triage", "Anthropic Claude API", "Key required for AI writing"],
              ].map(([a, b, c]) => (
                <tr key={a}>
                  <td className="py-1.5 pr-3">{a}</td>
                  <td className="py-1.5 pr-3 text-ink-700">{b}</td>
                  <td className="py-1.5 text-xs text-ink-500">{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card p-6">
          <h2 className="font-semibold">Known limits</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-700">
            <li>US dollar SEC filers only for now. Pakistan Stock Exchange companies need a different source, such as annual report PDFs.</li>
            <li>The checker verifies figures and citations. It does not judge whether an interpretation is fair, so read the reasoning critically.</li>
            <li>Sign is not checked: “fell 12.3%” and “−12.3%” both match a fact of −12.3%.</li>
            <li>Banks and insurers have different statement structures, so some ratios (gross margin, current ratio) do not apply to them.</li>
          </ul>
        </section>
      </div>

      <section className="card mt-6 p-6">
        <h2 className="font-semibold">Stack</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-700">
          Next.js 15 (App Router) and TypeScript, deployed on Vercel. The research runs in one serverless function that
          streams progress to the browser as newline-delimited JSON. Claude writes the note through the Anthropic SDK with
          structured outputs and server-side refusal fallbacks. Charts use Recharts, validation uses Zod, tests use Vitest.
          See the <code className="font-mono">README</code> and <code className="font-mono">docs/ARCHITECTURE.md</code> in the repository.
        </p>
      </section>
    </div>
  );
}
