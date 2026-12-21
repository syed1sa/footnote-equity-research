import type { ResearchReport } from "@/lib/types";
import { formatFactValue, formatValue, formatMoney } from "@/lib/facts";
export function ReportTables({ report, setOpen }: { report: ResearchReport; setOpen: (id: string) => void }) {
  const t = report.profile.ticker,
    byKey = (key: string) => report.facts.find((f) => f.key === key);
  return (
    <>
      {/* Statements */}
      <div className="card overflow-x-auto p-5" role="region" aria-label="Annual statements" tabIndex={0}>
        <p className="label">Reported figures and calculated margins · select a value for its source</p>
        <table className="num mt-3 w-full text-sm">
          <thead>
            <tr className="border-b border-ink-300 text-left text-xs text-ink-500">
              <th className="py-2 pr-4 font-medium">Line item</th>
              {report.annual.map((r) => (
                <th key={r.fy} className="py-2 pl-4 text-right font-medium">
                  FY{r.fy}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(
              [
                ["revenue", "Revenue"],
                ["grossProfit", "Gross profit"],
                ["grossMargin", "Gross margin"],
                ["operatingIncome", "Operating income"],
                ["operatingMargin", "Operating margin"],
                ["netIncome", "Net income"],
                ["consolidatedProfit", "Consolidated profit incl. outside interests"],
                ["basicIncome", "Income available to common (basic)"],
                ["netMargin", "Net margin"],
                ["epsDiluted", "Diluted EPS"],
                ["operatingCashFlow", "Operating cash flow"],
                ["capex", "Capital expenditure"],
                ["freeCashFlow", "Free cash flow"],
                ["cash", "Cash"],
                ["totalAssets", "Total assets"],
                ["totalLiabilities", "Total liabilities"],
                ["equity", "Equity"],
                ["longTermDebt", "Noncurrent debt"],
                ["currentDebt", "Current maturities"],
                ["shortBorrowings", "Short borrowing"],
                ["interestPaid", "Cash interest paid"],
              ] as const
            )
              .filter(
                ([k]) =>
                  (k !== "consolidatedProfit" && k !== "basicIncome") ||
                  report.annual.some((y) => y[k] !== undefined),
              )
              .map(([k, label]) => (
                <tr key={k} className="border-b border-ink-100 last:border-0">
                  <td className="py-1.5 pr-4 text-ink-700">{label}</td>
                  {report.annual.map((r) => {
                    if (k === "grossMargin" || k === "operatingMargin" || k === "netMargin") {
                      const f = byKey(t + ".ratio." + k + ".FY" + r.fy);
                      return (
                        <td key={r.fy} className="py-1.5 pl-4 text-right text-ink-700">
                          {f ? (
                            <button className="hover:underline" onClick={() => setOpen(f.id)}>
                              {formatFactValue(f)}
                            </button>
                          ) : (
                            "–"
                          )}
                        </td>
                      );
                    }
                    const id = r.factIds[k];
                    const val = r[k];
                    return (
                      <td key={r.fy} className="py-1.5 pl-4 text-right">
                        {id && val !== undefined ? (
                          <button
                            onClick={() => setOpen(id)}
                            className="hover:text-accent-600 hover:underline"
                          >
                            {k === "epsDiluted" ? `$${val.toFixed(2)}` : formatMoney(val)}
                          </button>
                        ) : (
                          <span className="text-ink-300">–</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {/* Peers */}
      {report.peers.length > 1 && (
        <div className="card overflow-x-auto p-5" role="region" aria-label="Comparison group" tabIndex={0}>
          <p className="label">Comparison group · check period ends and multiple bases</p>
          <p className="mt-1 text-sm">
            Medians use at least two eligible issuers with matching bases and similar period ends. Small
            groups are descriptive only.
          </p>
          <table className="num mt-3 w-full text-sm">
            <thead>
              <tr className="border-b border-ink-300 text-left text-xs text-ink-500">
                {[
                  "Company",
                  "FY",
                  "Revenue",
                  "Growth",
                  "Gross margin",
                  "Op. margin",
                  "Net margin",
                  "ROE",
                  "Market cap",
                  "P/E",
                  "P/S",
                ].map((h) => (
                  <th key={h} className={`py-2 font-medium ${h === "Company" ? "pr-4" : "pl-3 text-right"}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.peers.map((p) => {
                const cell = (key: string, v: number | undefined, unit: "USD" | "percent" | "x") => {
                  const id = p.factIds[key];
                  if (v === undefined || !id)
                    return <td className="py-1.5 pl-3 text-right text-ink-300">–</td>;
                  return (
                    <td className="py-1.5 pl-3 text-right">
                      <button onClick={() => setOpen(id)} className="hover:text-accent-600 hover:underline">
                        {formatValue(v, unit)}
                      </button>
                    </td>
                  );
                };
                return (
                  <tr
                    key={p.ticker}
                    className={`border-b border-ink-100 last:border-0 ${p.isSubject ? "bg-accent-100/40 font-medium" : ""}`}
                  >
                    <td className="py-1.5 pr-4">
                      <span className="font-mono font-semibold">{p.ticker}</span>{" "}
                      <span className="text-xs text-ink-500">{p.name}</span>
                      <small className="block">
                        {p.periodEnd} · close {p.quoteDate ?? "unavailable"} · P/E and P/S {p.basis}
                      </small>
                      <small className="block">{p.reason}</small>
                    </td>
                    <td className="py-1.5 pl-3 text-right text-ink-500">{p.fy}</td>
                    {cell("revenue", p.revenue, "USD")}
                    {cell("revenueGrowth", p.revenueGrowth, "percent")}
                    {cell("grossMargin", p.grossMargin, "percent")}
                    {cell("operatingMargin", p.operatingMargin, "percent")}
                    {cell("netMargin", p.netMargin, "percent")}
                    {cell("roe", p.roe, "percent")}
                    {cell("marketCap", p.marketCap, "USD")}
                    {cell("pe", p.pe, "x")}
                    {cell("ps", p.ps, "x")}
                  </tr>
                );
              })}
              {(() => {
                const med = (k: string) => byKey(`${t}.peerMedian.${k}`);
                const cells: [string, "percent" | "x" | "USD" | ""][] = [
                  ["", ""],
                  ["", ""],
                  ["revenueGrowth", "percent"],
                  ["grossMargin", "percent"],
                  ["operatingMargin", "percent"],
                  ["", ""],
                  ["", ""],
                  ["", ""],
                  ["pe", "x"],
                  ["ps", "x"],
                ];
                if (!cells.some(([k]) => k && med(k))) return null;
                return (
                  <tr className="border-t border-ink-300 text-ink-700">
                    <td className="py-1.5 pr-4 text-xs font-semibold uppercase tracking-wide">Peer median</td>
                    {cells.map(([k], i) => {
                      const f = k ? med(k) : undefined;
                      return (
                        <td key={i} className="py-1.5 pl-3 text-right">
                          {f ? (
                            <button
                              onClick={() => setOpen(f.id)}
                              className="hover:text-accent-600 hover:underline"
                            >
                              {formatFactValue(f)} <small>n={f.source.inputs?.length}</small>
                            </button>
                          ) : (
                            ""
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })()}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-ink-500">
            Different fiscal calendars can distort comparisons. Small samples are descriptive only.
          </p>
        </div>
      )}
    </>
  );
}
