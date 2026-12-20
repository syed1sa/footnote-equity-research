import Link from "next/link";
import { SearchBox } from "@/components/SearchBox";
import { configured } from "@/lib/guard";
export const dynamic = "force-dynamic";
export default function Home() {
  const live = configured();
  return (
    <div className="mx-auto max-w-6xl px-5 py-12 sm:py-24">
      <div className="grid items-center gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-20">
        <div>
          <p className="label text-accent-600">Equity research / US filings</p>
          <h1 className="mt-4 text-4xl font-semibold tracking-tight text-ink-950 sm:text-5xl sm:leading-[1.1]">
            Follow the numbers back to the filing.
          </h1>
          <p className="my-6 max-w-xl text-lg leading-relaxed text-ink-700">
            Compare reported results, inspect a calculation and see what data is missing. Start with a
            fictional company or reopen a saved report.
          </p>
          {live ? (
            <>
              <SearchBox
                allowAI={process.env.FOOTNOTE_FREE_AI === "true" && process.env.VERCEL_ENV === "production"}
              />
              <p className="mt-2 text-sm text-ink-700">
                Private live search · USD statements · access code required
              </p>
            </>
          ) : (
            <p className="mb-4 text-sm text-ink-700">
              Demo mode · live search is disabled on this installation.
            </p>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href="/demo" className="btn primary">
              Explore the demo →
            </Link>
            <Link href="/open" className="btn">
              Open saved report
            </Link>
          </div>
        </div>
        <div className="card p-6 shadow-sm sm:p-9">
          <p className="label">ACME · fictional example · FY2025</p>
          <h2 className="mt-6 text-xl font-medium">Operating margin</h2>
          <p className="mb-6 mt-1 font-mono text-5xl tracking-tight">30.0%</p>
          <dl className="divide-y divide-ink-100 border-y border-ink-100">
            {[
              ["Operating income", "$450M"],
              ["Revenue", "$1.50B"],
            ].map(([k, v]) => (
              <div className="flex justify-between py-4" key={k}>
                <dt>{k}</dt>
                <dd className="font-mono">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 text-sm text-ink-700">
            Operating income divided by revenue. Select a metric in the report to inspect its inputs.
          </p>
        </div>
      </div>
      <div className="mt-14 grid gap-6 border-t border-ink-300 pt-7 sm:grid-cols-3">
        {[
          [
            "Statement data",
            "Footnote extracts structured financial facts. Filing links point to related documents.",
          ],
          [
            "Transparent calculations",
            "Reported amounts, derived results and editable assumptions are labelled separately.",
          ],
          [
            "Evidence limits",
            "Checks compare claims with a local ledger. Always review the source before relying on a figure.",
          ],
        ].map(([t, d]) => (
          <section key={t}>
            <h2 className="font-semibold">{t}</h2>
            <p className="mt-2 text-sm leading-6 text-ink-700">{d}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
