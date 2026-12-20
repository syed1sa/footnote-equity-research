import Link from "next/link";
export const metadata = { title: "Method · Footnote" };
export default function Method() {
  return (
    <article className="mx-auto max-w-3xl space-y-7 px-5 py-12">
      <p className="label">Methodology</p>
      <h1 className="text-4xl font-semibold">From filing to observation</h1>
      {[
        [
          "Coverage",
          "Live reports use SEC Company Facts, submissions and selected inline XBRL from filed documents. Disclosures outside supported tags may be omitted. ExxonMobil’s pre-reorganisation periods retain their original SEC identifier. TSMC uses its 20-F dollar presentation. Class conversions rely on the security rights disclosed in the applicable filing.",
        ],
        [
          "Reporting periods",
          "Annual flows require comparable durations. The fiscal label comes from the filing near the period end when available. Differences in definitions or dates can block a comparison. A derived fourth quarter subtracts nine months from the fiscal year. A trailing year sums four consecutive quarters.",
        ],
        [
          "Prices and peers",
          "The latest session quote is timestamped and may be delayed. Scenarios use completed daily closes. Share classes with verified distribution rights are converted to equivalent units. The price of one class may differ from another. One-year statistics need at least 200 observations spanning at least 358 days without a gap over ten days. Peer multiples compare similar trailing or annual bases. Check the dates and sample sizes before drawing conclusions.",
        ],
        [
          "Quality checklist",
          "This adaptation uses year-end assets for returns and turnover. It requires falling noncurrent leverage and uses a 0.5% tolerance for diluted shares as a proxy. Reported issuance overrides stable shares. Missing inputs remain unknown. The separate returns on average assets and equity require both balances.",
        ],
        [
          "Enterprise value and scenarios",
          "The indicative bridge uses market value, noncurrent debt, current maturities, short borrowing and cash. Other claims and investments are excluded. The firm cash flow proxy adds back cash interest after an assumed 25% tax shield to operating cash flow less capex. The discount rate is an assumed cost of capital. These scenarios depend on the assumptions selected. When only one current debt line is presented, the app checks the complete current liability subtotal before using it. Obligations within other balances can remain outside the calculation.",
        ],
        [
          "Equity valuation",
          "Where a firm DCF lacks a cash-interest disclosure or debt breakdown, an equity scenario discounts operating cash flow less capital spending per share. It assumes flat net borrowing and makes no net cash adjustment. Interest reported in financing activities is deducted separately for TSMC. Bank dividends and insurer book value use separate scenarios. Growth implied by a market price is a break-even calculation.",
        ],
        [
          "Research notes",
          "Code renders the company, period, unit, value and citation together. An optional model can order observations, propose peers and classify headlines. Its interpretations are unverified. Unusable plans fall back to a data summary. Local checks cannot authenticate a filing or imported file.",
        ],
        [
          "Saved reports",
          "JSON includes the ledger, data origin, report date and scenario. Opening a file rechecks the claims locally. Older reports with uncertain origin retain the available tables. Never treat imported material as independently verified.",
        ],
      ].map(([h, p]) => (
        <section key={h}>
          <h2 className="mb-2 text-lg font-semibold">{h}</h2>
          <p className="leading-7 text-ink-700">{p}</p>
        </section>
      ))}
      <div className="flex flex-wrap gap-4 text-accent-600 underline">
        <Link href="/evals">Test results</Link>
        <a href="https://www.sec.gov/search-filings/edgar-application-programming-interfaces">
          SEC source coverage
        </a>
        <a href="https://pages.stern.nyu.edu/~adamodar/New_Home_Page/background/valintro.htm">
          Valuation framework
        </a>
      </div>
    </article>
  );
}
