"use client";

import { Fragment, useMemo, useState, useEffect } from "react";
import { download, toCsv, toMarkdown, provenance } from "@/lib/export";
import { formatFactValue } from "@/lib/facts";
import type { AgentId, Fact, ResearchReport } from "@/lib/types";
import { AgentPanel, type AgentState } from "./AgentPanel";
import dynamic from "next/dynamic";
import { Ledger } from "./Ledger";
import { ReportTables } from "./ReportTables";
const ChartSet = dynamic(() => import("./Charts").then((m) => m.ChartSet), {
  loading: () => <p role="status">Preparing charts…</p>,
});
import { SourceDrawer, type Lookup } from "./SourceDrawer";
import { MultipleLab, ValuationLab, initialScenario } from "./ValuationLab";
import { headlineTopic } from "@/lib/news/topics";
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

export function ReportView({
  report,
  agents,
  onRerun,
}: {
  report: ResearchReport;
  agents?: Record<AgentId, AgentState>;
  onRerun?: () => void;
}) {
  const [open, setOpen] = useState<string>();
  const [topic, setTopic] = useState("");
  const newsByTopic = useMemo(
    () => report.news.map((n) => ({ n, label: headlineTopic(n.title) })),
    [report.news],
  );
  const topics = Array.from(new Set(newsByTopic.map((r) => r.label))).sort();
  const model = report.valuation ?? report.equityModel;
  const simple =
    report.equityModel?.kind === "book" || report.equityModel?.kind === "earnings"
      ? report.equityModel
      : undefined;
  const [multiple, setMultiple] = useState(
    simple?.kind === "earnings"
      ? (report.earningsMultiple ?? Math.max(0.1, Math.min(10000, simple.price / simple.base)))
      : (report.bookMultiple ?? 1),
  );
  const [scenario, change] = useState(
    () => report.scenario ?? (model && !simple ? initialScenario(model) : undefined),
  );
  useEffect(() => {
    let closed: HTMLDetailsElement[] = [];
    const before = () => {
      closed = Array.from(
        document.querySelectorAll<HTMLDetailsElement>(".report article details:not([open])"),
      );
      closed.forEach((d) => (d.open = true));
    };
    const after = () => {
      closed.forEach((d) => (d.open = false));
      closed = [];
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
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
  const quote = byKey(t + ".price.session");
  const kpis: { label: string; fact?: Fact }[] = [
    { label: `Revenue ${fy}`, fact: byKey(`${t}.revenue.${fy}`) },
    { label: "Revenue growth", fact: byKey(`${t}.ratio.revenueGrowth.${fy}`) },
    { label: "Operating margin", fact: byKey(`${t}.ratio.operatingMargin.${fy}`) },
    { label: `Free cash flow ${fy}`, fact: byKey(`${t}.freeCashFlow.${fy}`) },
    { label: "Market cap", fact: byKey(`${t}.marketCap`) },
    {
      label: byKey(`${t}.pe`) ? "P/E" : "Annual P/E",
      fact: byKey(`${t}.pe`) ?? byKey(`${t}.equityModel.pe`),
    },
  ];
  const ck = report.check;
  const saved = {
    ...report,
    scenario,
    bookMultiple: simple?.kind === "book" ? multiple : undefined,
    earningsMultiple: simple?.kind === "earnings" ? multiple : undefined,
  };

  const exportMd = () =>
    download(`${t}-research-${report.generatedAt.slice(0, 10)}.md`, toMarkdown(saved), "text/markdown");
  const exportCsv = () =>
    download(`${t}-fact-ledger-${report.generatedAt.slice(0, 10)}.csv`, toCsv(saved), "text/csv");
  const exportJson = () =>
    download(
      `${t}-research-${report.generatedAt.slice(0, 10)}.json`,
      JSON.stringify(saved, null, 2),
      "application/json",
    );

  return (
    <div className="report mx-auto max-w-7xl px-3 py-7 sm:px-6">
      <div className="mb-5 flex flex-wrap gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        <strong>{provenance(report)}</strong>{" "}
        {last ? <>· FY ended {last.periodEnd} · USD</> : "· Native currencies"}{" "}
        {report.prices.length > 0 && <>· Close {report.prices.at(-1)?.date}</>}
      </div>
      {quote && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-700">
          <button className="font-semibold text-accent-600 underline" onClick={() => setOpen(quote.id)}>
            Session quote {formatFactValue(quote)} · {quote.id}
          </button>
          <span>{quote.period} · May be delayed. Scenarios use the completed daily close.</span>
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-500">
            <span className="font-mono font-semibold text-ink-900">{t}</span>
            {report.profile.exchange && <span>· {report.profile.exchange}</span>}
            {report.profile.sicDescription && <span>· {report.profile.sicDescription}</span>}
            <span>· CIK {report.profile.cik}</span>
          </div>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">{report.profile.name}</h1>
          <p className="mt-1 text-sm text-ink-500">
            Generated {new Date(report.generatedAt).toLocaleString()} in{" "}
            {(report.durationMs / 1000).toFixed(0)}s ·{" "}
            {report.note.writer === "llm"
              ? `observations ordered by ${report.note.model}`
              : "deterministic data summary"}
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <button
            onClick={exportMd}
            className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm hover:bg-ink-100"
          >
            Markdown
          </button>
          <button
            onClick={exportJson}
            className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm hover:bg-ink-100"
          >
            JSON
          </button>
          <button
            onClick={exportCsv}
            className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm hover:bg-ink-100"
          >
            Ledger CSV
          </button>
          <button
            onClick={() => window.print()}
            className="rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm hover:bg-ink-100"
          >
            Print / PDF
          </button>
          {onRerun && (
            <button
              onClick={onRerun}
              className="rounded-lg bg-ink-900 px-3 py-2 text-sm font-medium text-white hover:bg-ink-800"
            >
              Run again
            </button>
          )}
        </div>
      </div>

      <nav
        aria-label="Report sections"
        className="no-print sticky top-14 z-20 mt-6 hidden flex-wrap gap-6 border-y border-ink-300 bg-[#f7f8fa] py-3 text-sm font-medium md:flex"
      >
        {(report.referenceOnly
          ? ["Overview", "References", "Ledger"]
          : ["Overview", "Statements", "Quality", "Valuation", "References", "Ledger"]
        ).map((name) => (
          <a className="hover:text-accent-600" key={name} href={"#" + name.toLowerCase()}>
            {name}
          </a>
        ))}
      </nav>
      <div id="overview" />
      {report.warnings.length > 0 && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {report.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}

      {report.referenceOnly ? (
        <>
          <section className="card mt-6 p-5">
            <h2 className="text-xl font-semibold">Filing snapshot</h2>
            <p className="mt-1 text-sm text-ink-700">
              The ledger preserves the reported currency and dates. Annual valuation is unavailable.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {report.facts
                .filter(
                  (f) =>
                    f.key === t + ".price.last" ||
                    ["revenue", "netIncome", "totalAssets", "cash", "totalLiabilities"].some((k) =>
                      f.key.startsWith(t + ".original." + k + "."),
                    ),
                )
                .map((f) => (
                  <button
                    key={f.id}
                    className="min-w-0 rounded-lg border border-ink-200 p-3 text-left hover:border-ink-500"
                    onClick={() => setOpen(f.id)}
                  >
                    <span className="block break-words text-xs text-ink-700">{f.label}</span>
                    <span className="num my-1 block font-semibold">{formatFactValue(f)}</span>
                    <span className="text-xs text-accent-600">
                      {f.period} · {f.id}
                    </span>
                  </button>
                ))}
            </div>
          </section>
        </>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {kpis.map((k) => (
              <button
                key={k.label}
                disabled={!k.fact}
                onClick={() => k.fact && setOpen(k.fact.id)}
                className="card p-4 text-left transition enabled:hover:border-ink-500"
              >
                <p className="label">{k.label}</p>
                <p className="num mt-2 text-xl font-semibold">{k.fact ? formatFactValue(k.fact) : "n/a"}</p>
                {k.fact && <p className="mt-1 font-mono text-[10.5px] text-accent-600">{k.fact.id}</p>}
              </button>
            ))}
          </div>

          <div className="my-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
            <article className="card p-6">
              <p className="label">Data summary</p>
              <h2 className="mb-4 mt-2 text-2xl font-semibold tracking-tight">{report.note.headline}</h2>
              {!report.withheld && (
                <>
                  <p className="mb-4 border-l-2 border-accent-600 pl-4 leading-7">
                    <CitedText text={report.note.summary} onCite={setOpen} />
                  </p>
                  {report.note.sections.map((s, i) => (
                    <details className="border-t border-ink-100 py-3" key={s.id} open={i === 0}>
                      <summary className="font-semibold">{s.title}</summary>
                      {s.paragraphs.map((p, index) => (
                        <p key={index} className="mt-2 text-sm leading-6">
                          <CitedText text={p.text} onCite={setOpen} />
                        </p>
                      ))}
                    </details>
                  ))}
                </>
              )}
            </article>
            <aside className="card p-5">
              <h2 className="text-lg font-semibold">Evidence checks</h2>
              <p className="mt-3 text-sm">
                {report.withheld
                  ? "Narrative withheld"
                  : ck.numbersFound
                    ? `${ck.numbersVerified} of ${ck.numbersFound} claims matched the ledger`
                    : "No claims assessed"}
              </p>
              <p className="mt-1 text-sm">
                {ck.citationsValid} of {ck.citationsFound} references resolve locally
              </p>
              <p className="mt-1 text-sm">
                {ck.unassessed} unassessed · {ck.issues.length} conflicts
              </p>
              <p className="my-3 text-sm text-ink-700">
                The original sources and interpretations have not been independently verified.
              </p>
              {ck.issues.slice(0, 5).map((i, j) => (
                <p key={j} className="text-sm text-red-800">
                  {i.sectionId} · {i.message}
                </p>
              ))}
              <h3 className="mt-5 font-semibold">Exceptions</h3>
              <p className="my-2 text-sm">
                {report.warnings.length} warnings ·{" "}
                {report.quality ? (
                  <>
                    {report.quality.tests.filter((x) => x.pass === false).length} failed checks ·{" "}
                    {report.quality.tests.filter((x) => x.pass === undefined).length} unavailable
                  </>
                ) : (
                  "Quality checklist omitted"
                )}
              </p>
              <a href="#ledger" className="text-sm text-accent-600 underline">
                Search the evidence →
              </a>
            </aside>
          </div>
          <div className="space-y-5">
            <h2 id="statements" className="text-2xl font-semibold">
              Financial performance
            </h2>
            <ChartSet report={report} />
            <ReportTables report={report} setOpen={setOpen} />
            <div id="quality">
              {report.quality ? (
                <QualityCard q={report.quality} facts={lookup.facts} onCite={setOpen} />
              ) : (
                <p>Quality checks unavailable.</p>
              )}
            </div>
            {simple ? (
              <MultipleLab v={simple} multiple={multiple} setMultiple={setMultiple} onCite={setOpen} />
            ) : scenario && model ? (
              <ValuationLab v={model} a={scenario} change={change} onCite={setOpen} />
            ) : (
              <section id="valuation" className="card p-5">
                Valuation unavailable. Check the data exceptions above.
              </section>
            )}
          </div>
        </>
      )}
      <div className="mt-5 space-y-5">
        <section id="references" className="card p-5">
          <h2 className="font-semibold">Related filings</h2>
          <p className="mb-3 text-sm text-ink-700">Document metadata only. No full-text analysis.</p>
          <div className="flex flex-wrap gap-2">
            {report.filings.map((f) => (
              <button key={f.id} className="btn" onClick={() => setOpen(f.id)}>
                {f.form} · {f.filed} · {f.id}
              </button>
            ))}
          </div>
        </section>
        {/* News */}
        {report.news.length > 0 && (
          <div className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">Headlines</h2>
                <p className="mt-1 text-xs text-ink-700">
                  Topics use words in the headline. Interpretations are unverified.
                </p>
              </div>
              {topics.length > 1 && (
                <label className="no-print block min-w-0 max-w-full text-sm">
                  <span className="sr-only">Filter headlines by topic</span>
                  <select
                    className="block max-w-full rounded-lg border border-ink-300 bg-white p-2"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                  >
                    <option value="">All topics ({report.news.length})</option>
                    {topics.map((t) => (
                      <option key={t} value={t}>
                        {t} ({newsByTopic.filter((x) => x.label === t).length})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <ul className="mt-3 divide-y divide-ink-100" aria-label="News headlines">
              {newsByTopic.map(({ n, label }) => (
                <li
                  key={n.id}
                  className={`${topic && topic !== label ? "hidden print:flex" : "flex"} flex-wrap gap-3 py-2.5`}
                >
                  <button className="cite mt-0.5 h-fit" onClick={() => setOpen(n.id)}>
                    {n.id}
                  </button>
                  <div className="min-w-0 flex-1">
                    <a
                      href={n.url || undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-medium hover:underline"
                    >
                      {n.title}
                    </a>
                    <p className="mt-0.5 text-xs text-ink-500">
                      <span className="font-medium text-ink-700">{label}</span> · {n.publisher} ·{" "}
                      {n.published.slice(0, 10)}
                      {n.why && <> · Interpretation · {n.why}</>}
                    </p>
                  </div>
                  {n.sentiment && (
                    <span
                      className={`h-fit shrink-0 rounded-full px-2 py-0.5 text-[11px] ${
                        n.sentiment === "positive"
                          ? "bg-emerald-50 text-emerald-700"
                          : n.sentiment === "negative"
                            ? "bg-red-50 text-red-700"
                            : "bg-ink-100 text-ink-700"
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
        <Ledger facts={report.facts} onCite={setOpen} />
        {agents && (
          <details className="card no-print p-4">
            <summary>Run details</summary>
            <AgentPanel agents={agents} />
          </details>
        )}
      </div>
      {open && <SourceDrawer id={open} lookup={lookup} onClose={() => setOpen(undefined)} />}
    </div>
  );
}
