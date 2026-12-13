import Link from "next/link";
import { SearchBox } from "@/components/SearchBox";
import evals from "@/data/eval-results.json";

const EXAMPLES = [
  ["NVDA", "NVIDIA"],
  ["MSFT", "Microsoft"],
  ["AAPL", "Apple"],
  ["JPM", "JPMorgan Chase"],
  ["KO", "Coca-Cola"],
  ["COST", "Costco"],
];

const AGENTS = [
  ["Resolver", "Finds the company in the SEC register and loads its filing history."],
  ["Filings agent", "Reads XBRL financial statements from 10-K and 10-Q filings, handling restatements and renamed line items."],
  ["Market agent", "Loads two years of daily prices."],
  ["News agent", "Collects the last 30 days of headlines and rates each one for relevance, sentiment and materiality."],
  ["Financials agent", "Computes every ratio and multiple in code, never in the model, and links each to its inputs."],
  ["Peers agent", "Picks comparable companies, verifies them against SEC records and builds the same metrics for each."],
  ["Writer agent", "Writes the note from a numbered fact table and must cite a source for every figure."],
  ["Fact-checker", "Reads every number in the draft, matches it to the cited source and sends errors back for a rewrite."],
];

export default function Home() {
  return (
    <div>
      <section className="border-b border-ink-300/60 bg-white">
        <div className="mx-auto max-w-4xl px-5 pb-16 pt-20 text-center">
          <p className="label mb-4">Multi-agent equity research</p>
          <h1 className="text-4xl font-semibold tracking-tight text-ink-950 sm:text-5xl">
            Research notes where every figure
            <br className="hidden sm:block" /> has a footnote.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-ink-700">
            Name a company. Eight agents read its SEC filings, prices, news and peers, compute the ratios in code, write
            the note, and fact-check it line by line before you see it.
          </p>
          <div className="mx-auto mt-9 max-w-2xl">
            <SearchBox autoFocus />
          </div>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {EXAMPLES.map(([t, n]) => (
              <Link
                key={t}
                href={`/research/${t}`}
                className="rounded-full border border-ink-300 bg-white px-3 py-1 text-sm text-ink-700 transition hover:border-ink-700 hover:text-ink-950"
              >
                <span className="font-mono font-semibold">{t}</span> <span className="text-ink-500">{n}</span>
              </Link>
            ))}
          </div>
          <div className="mt-6 flex flex-wrap justify-center gap-3 text-sm">
            <Link href="/demo" className="rounded-lg border border-ink-900 px-4 py-2 font-medium text-ink-900 transition hover:bg-ink-900 hover:text-white">
              Watch a demo run, no keys needed
            </Link>
            <Link href="/open" className="rounded-lg px-4 py-2 text-ink-700 hover:text-ink-950">
              Open a saved report
            </Link>
          </div>
          <p className="mt-6 text-xs text-ink-500">
            Covers US-listed companies that file with the SEC and report in US dollars. Pakistan Stock Exchange support is planned.
          </p>
        </div>
      </section>

      <section className="mx-auto grid max-w-7xl gap-4 px-5 py-12 sm:grid-cols-3">
        {[
          ["Every figure cited", "Each number links to the filing, price feed or headline it came from, down to the XBRL concept and accession number."],
          ["Maths done in code", "Margins, returns, growth rates and multiples are computed by tested code. The model only writes words."],
          [
            "Checked before you read it",
            `A deterministic fact-checker verifies each figure. On the test suite it caught ${evals.adversarial.caught} of ${evals.adversarial.mutations} planted errors.`,
          ],
        ].map(([t, d]) => (
          <div key={t} className="card p-6">
            <h3 className="font-semibold text-ink-950">{t}</h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-700">{d}</p>
          </div>
        ))}
      </section>

      <section className="mx-auto max-w-7xl px-5">
        <div className="card p-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="label">The pipeline</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight">Eight agents, one ledger of facts</h2>
            </div>
            <Link href="/how-it-works" className="text-sm font-medium text-accent-600 hover:underline">
              Read the architecture →
            </Link>
          </div>
          <ol className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
            {AGENTS.map(([name, desc], i) => (
              <li key={name} className="flex gap-3">
                <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink-100 font-mono text-xs font-semibold text-ink-700">
                  {i + 1}
                </span>
                <div>
                  <p className="text-sm font-semibold">{name}</p>
                  <p className="mt-1 text-sm leading-relaxed text-ink-700">{desc}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </div>
  );
}
