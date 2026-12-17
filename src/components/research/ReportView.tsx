"use client";

import { Fragment, useMemo, useState } from "react";
import { download, toCsv, toMarkdown } from "@/lib/export";
import { formatFactValue, formatMoney, formatValue } from "@/lib/facts";
import type { AgentId, Fact, ResearchReport } from "@/lib/types";
import { AgentPanel, type AgentState } from "./AgentPanel";
import { IncomeChart, MarginChart, PriceChart, QuarterChart } from "./Charts";
import { SourceDrawer, type Lookup } from "./SourceDrawer";
import { ValuationLab } from "./ValuationLab";
import { QualityCard } from "./QualityCard";

const CITE = /\[((?:[FNS]\d+)(?:\s*,\s*[FNS]\d+)*)\]/g;

function CitedText({ text, onCite }: { text: string; onCite: (id: string) => void }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(CITE)) {
    parts.push(text.slice(last, m.index));
    const ids = m[1].split(",").map((s) => s.trim());
    parts.push(
      <Fragment key={m.index}>
        {ids.map((id) => (
          <button key={id} className="cite" onClick={() => onCite(id)} title={`Source ${id}`}>
            {id}
          </button>
        ))}
      </Fragment>,
    );
    last = (m.index ?? 0) + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

const STANCE: Record<string, string> = {
  constructive: "bg-emerald-50 text-emerald-700 border-emerald-200",
  balanced: "bg-ink-100 text-ink-700 border-ink-300",
  cautious: "bg-amber-50 text-amber-800 border-amber-200",
};

export function ReportView({ report, agents, onRerun }: { report: ResearchReport; agents?: Record<AgentId, AgentState>; onRerun?: () => void }) {
  const [open, setOpen] = useState<string>();
  const [showAllFacts, setShowAllFacts] = useState(false);
  const lookup: Lookup = useMemo(
    () => ({
      facts: new Map(report.facts.map((f) => [f.id, f])),
      news: new Map(report.news.map((n) => [n.id, n])),
      filings: new Map(report.filings.map((f) => [f.id, f])),
    }),
    [report],
  );
  const byKey = (k: string) => report.facts.find((f) => f.key === k);
  const t = report.profile.ticker;
  const last = report.annual[report.annual.length - 1];
  const fy = last ? `FY${last.fy}` : "";
  const kpis: { label: string; fact?: Fact }[] = [
    { label: `Revenue ${fy}`, fact: byKey(`${t}.revenue.${fy}`) },
    { label: "Revenue growth", fact: byKey(`${t}.ratio.revenueGrowth.${fy}`) },
    { label: "Operating margin", fact: byKey(`${t}.ratio.operatingMargin.${fy}`) },
    { label: `Free cash flow ${fy}`, fact: byKey(`${t}.freeCashFlow.${fy}`) },
    { label: "Market cap", fact: byKey(`${t}.marketCap`) },
    { label: "P/E", fact: byKey(`${t}.pe`) },
  ];
  const ck = report.check;
  const scoreColor = ck.score >= 95 ? "text-emerald-600" : ck.score >= 80 ? "text-amber-600" : "text-red-600";
  const cik = String(Number(report.profile.cik));

  const exportMd = () => download(`${t}-research-${report.generatedAt.slice(0, 10)}.md`, toMarkdown(report), "text/markdown");
  const exportCsv = () => download(`${t}-fact-ledger-${report.generatedAt.slice(0, 10)}.csv`, toCsv(report), "text/csv");
  const exportJson = () => download(`${t}-research-${report.generatedAt.slice(0, 10)}.json`, JSON.stringify(report, null, 2), "application/json");

  return (
    <div className="mx-auto max-w-7xl px-5 py-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-500">
            <span className="font-mono font-semibold text-ink-900">{t}</span>
            {report.profile.exchange && <span>· {report.profile.exchange}</span>}
            {report.profile.sicDescription && <span>· {report.profile.sicDescription}</span>}
            <a className="hover:underline" href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}`} target="_blank" rel="noreferrer">
              · CIK {cik} ↗
            </a>
          </div>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">{report.profile.name}</h1>
          <p className="mt-1 text-sm text-ink-500">
            Generated {new Date(report.generatedAt).toLocaleString()} in {(report.durationMs / 1000).toFixed(0)}s ·{" "}
            {report.note.writer === "llm" ? `written by ${report.note.model}` : "template writer (no AI model used)"}
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <button onClick={exportMd} className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm hover:bg-ink-100">Markdown</button>
          <button onClick={exportJson} className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm hover:bg-ink-100">JSON</button>
          <button onClick={exportCsv} className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm hover:bg-ink-100">Ledger CSV</button>
          <button onClick={() => window.print()} className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm hover:bg-ink-100">Print / PDF</button>
          {onRerun && (
            <button onClick={onRerun} className="rounded-lg bg-ink-900 px-3 py-2 text-sm font-medium text-white hover:bg-ink-800">Run again</button>
          )}
        </div>
      </div>

      {report.warnings.length > 0 && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {report.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}

      {/* KPIs */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {kpis.map((k) => (
          <button key={k.label} disabled={!k.fact} onClick={() => k.fact && setOpen(k.fact.id)} className="card p-4 text-left transition enabled:hover:border-ink-500">
            <p className="label">{k.label}</p>
            <p className="num mt-2 text-xl font-semibold">{k.fact ? formatFactValue(k.fact) : "n/a"}</p>
            {k.fact && <p className="mt-1 font-mono text-[10.5px] text-accent-600">{k.fact.id}</p>}
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_330px]">
        <div className="space-y-6">
          {/* Note */}
          <article className="card p-7">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${STANCE[report.note.stance]}`}>{report.note.stance} view</span>
              <span className="text-xs text-ink-500">Research note · not investment advice</span>
            </div>
            <h2 className="mt-3 text-2xl font-semibold leading-snug tracking-tight">{report.note.headline}</h2>
            <p className="mt-4 border-l-2 border-ink-900 pl-4 text-[15px] leading-7 text-ink-800">
              <CitedText text={report.note.summary} onCite={setOpen} />
            </p>
            {report.note.sections.map((s) => (
              <section key={s.id} className="mt-7">
                <h3 className="text-base font-semibold">{s.title}</h3>
                {s.paragraphs.map((p, i) => (
                  <p key={i} className="mt-2 text-[15px] leading-7 text-ink-800">
                    <CitedText text={p.text} onCite={setOpen} />
                  </p>
                ))}
              </section>
            ))}
          </article>

          {/* Charts */}
          <div className="grid gap-6 md:grid-cols-2">
            <div className="card p-5 md:col-span-2">
              <p className="label">Share price, two years</p>
              <div className="mt-3">
                <PriceChart prices={report.prices} />
              </div>
            </div>
            <div className="card p-5">
              <p className="label">Revenue, net income and free cash flow</p>
              <div className="mt-3">
                <IncomeChart annual={report.annual} />
              </div>
            </div>
            {(report.quarters?.length ?? 0) > 0 && (
              <div className="card p-5 md:col-span-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="label">Last eight quarters</p>
                  <p className="text-xs text-ink-500">Lighter bars are fourth quarters derived as the full year minus nine months.</p>
                </div>
                <div className="mt-3">
                  <QuarterChart quarters={report.quarters} />
                </div>
              </div>
            )}
            <div className="card p-5">
              <p className="label">Margins</p>
              <div className="mt-3">
                <MarginChart annual={report.annual} />
              </div>
            </div>
          </div>

          {report.valuation && <ValuationLab v={report.valuation} onCite={setOpen} />}
          {report.quality && <QualityCard q={report.quality} facts={lookup.facts} onCite={setOpen} />}

          {/* Statements */}
          <div className="card overflow-x-auto p-5">
            <p className="label">Annual figures from XBRL (click any figure for its source)</p>
            <table className="num mt-3 w-full text-sm">
              <thead>
                <tr className="border-b border-ink-300 text-left text-xs text-ink-500">
                  <th className="py-2 pr-4 font-medium">Line item</th>
                  {report.annual.map((r) => (
                    <th key={r.fy} className="py-2 pl-4 text-right font-medium">FY{r.fy}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["revenue", "Revenue"],
                    ["grossProfit", "Gross profit"],
                    ["operatingIncome", "Operating income"],
                    ["netIncome", "Net income"],
                    ["epsDiluted", "Diluted EPS"],
                    ["operatingCashFlow", "Operating cash flow"],
                    ["capex", "Capital expenditure"],
                    ["freeCashFlow", "Free cash flow"],
                    ["cash", "Cash"],
                    ["totalAssets", "Total assets"],
                    ["totalLiabilities", "Total liabilities"],
                    ["equity", "Equity"],
                    ["longTermDebt", "Long-term debt"],
                  ] as const
                ).map(([k, label]) => (
                  <tr key={k} className="border-b border-ink-100 last:border-0">
                    <td className="py-1.5 pr-4 text-ink-700">{label}</td>
                    {report.annual.map((r) => {
                      const id = r.factIds[k];
                      const val = r[k];
                      return (
                        <td key={r.fy} className="py-1.5 pl-4 text-right">
                          {id && val !== undefined ? (
                            <button onClick={() => setOpen(id)} className="hover:text-accent-600 hover:underline">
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
            <div className="card overflow-x-auto p-5">
              <p className="label">Peer comparison, latest fiscal year</p>
              <table className="num mt-3 w-full text-sm">
                <thead>
                  <tr className="border-b border-ink-300 text-left text-xs text-ink-500">
                    {["Company", "FY", "Revenue", "Growth", "Gross margin", "Op. margin", "Net margin", "ROE", "Market cap", "P/E", "P/S"].map((h) => (
                      <th key={h} className={`py-2 font-medium ${h === "Company" ? "pr-4" : "pl-3 text-right"}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.peers.map((p) => {
                    const cell = (key: string, v: number | undefined, unit: "USD" | "percent" | "x") => {
                      const id = p.factIds[key];
                      if (v === undefined || !id) return <td className="py-1.5 pl-3 text-right text-ink-300">–</td>;
                      return (
                        <td className="py-1.5 pl-3 text-right">
                          <button onClick={() => setOpen(id)} className="hover:text-accent-600 hover:underline">{formatValue(v, unit)}</button>
                        </td>
                      );
                    };
                    return (
                      <tr key={p.ticker} className={`border-b border-ink-100 last:border-0 ${p.isSubject ? "bg-accent-100/40 font-medium" : ""}`}>
                        <td className="py-1.5 pr-4">
                          <span className="font-mono font-semibold">{p.ticker}</span> <span className="text-xs text-ink-500">{p.name}</span>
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
                    const cells: [string, "percent" | "x" | "USD" | ""][] = [["", ""], ["", ""], ["revenueGrowth", "percent"], ["grossMargin", "percent"], ["operatingMargin", "percent"], ["", ""], ["", ""], ["", ""], ["pe", "x"], ["ps", "x"]];
                    if (!cells.some(([k]) => k && med(k))) return null;
                    return (
                      <tr className="border-t border-ink-300 text-ink-700">
                        <td className="py-1.5 pr-4 text-xs font-semibold uppercase tracking-wide">Peer median</td>
                        {cells.map(([k], i) => {
                          const f = k ? med(k) : undefined;
                          return (
                            <td key={i} className="py-1.5 pl-3 text-right">
                              {f ? (
                                <button onClick={() => setOpen(f.id)} className="hover:text-accent-600 hover:underline">{formatFactValue(f)}</button>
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
              <p className="mt-3 text-xs text-ink-500">Peers report on different fiscal calendars; the FY column shows which year each row uses.</p>
            </div>
          )}

          {/* News */}
          {report.news.length > 0 && (
            <div className="card p-5">
              <p className="label">News, last 30 days</p>
              <ul className="mt-3 divide-y divide-ink-100">
                {report.news.map((n) => (
                  <li key={n.id} className="flex gap-3 py-2.5">
                    <button className="cite mt-0.5 h-fit" onClick={() => setOpen(n.id)}>{n.id}</button>
                    <div className="min-w-0 flex-1">
                      <a href={n.url} target="_blank" rel="noreferrer" className="text-sm font-medium hover:underline">{n.title}</a>
                      <p className="mt-0.5 text-xs text-ink-500">
                        {n.publisher} · {n.published.slice(0, 10)}
                        {n.why && <> · {n.why}</>}
                      </p>
                    </div>
                    {n.sentiment && (
                      <span
                        className={`h-fit shrink-0 rounded-full px-2 py-0.5 text-[11px] ${
                          n.sentiment === "positive" ? "bg-emerald-50 text-emerald-700" : n.sentiment === "negative" ? "bg-red-50 text-red-700" : "bg-ink-100 text-ink-700"
                        }`}
                      >
                        {n.sentiment} · {n.materiality}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Fact ledger */}
          <div className="card p-5">
            <div className="flex items-center justify-between">
              <p className="label">Fact ledger · {report.facts.length} facts</p>
              <button onClick={() => setShowAllFacts((s) => !s)} className="no-print text-xs font-medium text-accent-600 hover:underline">
                {showAllFacts ? "Show fewer" : "Show all"}
              </button>
            </div>
            <table className="num mt-3 w-full text-xs">
              <thead>
                <tr className="border-b border-ink-300 text-left text-ink-500">
                  <th className="py-1.5 pr-3 font-medium">Id</th>
                  <th className="py-1.5 pr-3 font-medium">Fact</th>
                  <th className="py-1.5 pr-3 font-medium">Period</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Value</th>
                  <th className="py-1.5 font-medium">Source</th>
                </tr>
              </thead>
              <tbody>
                {report.facts
                  .filter((f) => showAllFacts || f.key.startsWith(`${t}.`))
                  .slice(0, showAllFacts ? undefined : 40)
                  .map((f) => (
                    <tr key={f.id} className="border-b border-ink-100 last:border-0">
                      <td className="py-1 pr-3">
                        <button className="cite" onClick={() => setOpen(f.id)}>{f.id}</button>
                      </td>
                      <td className="py-1 pr-3">
                        {f.key.startsWith("peer:") && <span className="mr-1 font-mono text-ink-500">{f.key.slice(5).split(".")[0]}</span>}
                        {f.label}
                      </td>
                      <td className="py-1 pr-3 text-ink-500">{f.period}</td>
                      <td className="py-1 pr-3 text-right">{formatFactValue(f)}</td>
                      <td className="py-1 text-ink-500">{f.source.kind === "computed" ? f.source.formula : `${f.source.provider}${f.source.form ? ` · ${f.source.form}` : ""}`}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Sidebar */}
        <aside className="space-y-6 lg:sticky lg:top-20 lg:self-start">
          <div className="card p-5">
            <p className="label">Fact-check</p>
            <div className="mt-2 flex items-baseline gap-2">
              <span className={`num text-4xl font-semibold ${scoreColor}`}>{ck.score}</span>
              <span className="text-sm text-ink-500">/ 100</span>
            </div>
            <dl className="mt-4 space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-ink-700">Figures matched to a cited source</dt><dd className="num font-medium">{ck.numbersVerified} / {ck.numbersFound}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-700">Citations that resolve</dt><dd className="num font-medium">{ck.citationsValid} / {ck.citationsFound}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-700">Sentences without a citation</dt><dd className="num font-medium">{ck.uncitedSentences}</dd></div>
            </dl>
            {ck.issues.length > 0 && (
              <ul className="mt-4 space-y-2">
                {ck.issues.map((i, n) => (
                  <li key={n} className={`rounded-md px-3 py-2 text-xs ${i.severity === "error" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
                    <p className="font-medium">{i.message}</p>
                    <p className="mt-1 line-clamp-2 opacity-80">“{i.excerpt}”</p>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-xs leading-relaxed text-ink-500">
              Checked by code, not by a model: every figure in the note is parsed and compared with the source it cites,
              allowing only for rounding.
            </p>
          </div>
          {agents && (
            <div className="card no-print p-3">
              <p className="label px-3 pt-2">Agent run</p>
              <AgentPanel agents={agents} compact />
            </div>
          )}
          {report.filings.length > 0 && (
            <div className="card p-5">
              <p className="label">Filings read</p>
              <ul className="mt-2 space-y-1.5 text-sm">
                {report.filings.map((f) => (
                  <li key={f.id} className="flex items-center gap-2">
                    <button className="cite" onClick={() => setOpen(f.id)}>{f.id}</button>
                    <a href={f.url} target="_blank" rel="noreferrer" className="hover:underline">{f.form}</a>
                    <span className="text-xs text-ink-500">filed {f.filed}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>

      <SourceDrawer id={open} lookup={lookup} onClose={() => setOpen(undefined)} onOpen={setOpen} />
    </div>
  );
}
