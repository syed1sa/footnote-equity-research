"use client";

import { formatFactValue } from "@/lib/facts";
import type { Fact, FilingRef, NewsItem } from "@/lib/types";

export interface Lookup {
  facts: Map<string, Fact>;
  news: Map<string, NewsItem>;
  filings: Map<string, FilingRef & { id: string }>;
}

const Row = ({ k, v }: { k: string; v?: React.ReactNode }) =>
  v ? (
    <div className="grid grid-cols-[110px_1fr] gap-3 border-b border-ink-100 py-2 text-sm last:border-0">
      <dt className="text-ink-500">{k}</dt>
      <dd className="break-words">{v}</dd>
    </div>
  ) : null;

export function SourceDrawer({ id, lookup, onClose, onOpen }: { id?: string; lookup: Lookup; onClose: () => void; onOpen: (id: string) => void }) {
  if (!id) return null;
  const f = lookup.facts.get(id);
  const n = lookup.news.get(id);
  const fl = lookup.filings.get(id);
  return (
    <div className="no-print fixed inset-0 z-40 flex justify-end bg-ink-950/20" onClick={onClose}>
      <aside className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <p className="label">Source {id}</p>
            <h3 className="mt-1 text-lg font-semibold">{f?.label ?? n?.title ?? (fl ? `${fl.form} filing` : "Not found")}</h3>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-ink-500 hover:bg-ink-100" aria-label="Close">
            ✕
          </button>
        </div>

        {f && (
          <>
            <p className="num mt-4 font-mono text-3xl font-semibold">{formatFactValue(f)}</p>
            <dl className="mt-5">
              <Row k="Period" v={f.period} />
              <Row k="Provider" v={f.source.provider} />
              <Row k="Document" v={f.source.title} />
              <Row k="Form" v={f.source.form} />
              <Row k="Accession no." v={f.source.accession && <span className="font-mono text-xs">{f.source.accession}</span>} />
              <Row k="XBRL concept" v={f.source.concept && <span className="font-mono text-xs">{f.source.concept}</span>} />
              <Row k="Raw value" v={typeof f.value === "number" && <span className="num font-mono text-xs">{f.value.toLocaleString("en-US", { maximumFractionDigits: 6 })}</span>} />
              <Row k="Formula" v={f.source.formula && <span className="font-mono text-xs">{f.source.formula}</span>} />
              <Row
                k="Inputs"
                v={
                  f.source.inputs?.length ? (
                    <span className="flex flex-wrap gap-1">
                      {f.source.inputs.map((i) => (
                        <button key={i} className="cite" onClick={() => onOpen(i)}>
                          {i}
                        </button>
                      ))}
                    </span>
                  ) : undefined
                }
              />
            </dl>
            {f.source.url && (
              <a href={f.source.url} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-1 rounded-lg bg-ink-900 px-4 py-2 text-sm font-medium text-white hover:bg-ink-800">
                Open the original ↗
              </a>
            )}
            {f.source.kind === "sec-xbrl" && (
              <p className="mt-4 text-xs leading-relaxed text-ink-500">
                The link opens the filing index on SEC EDGAR. The figure is the value tagged with the XBRL concept above
                in that filing; open the financial report or the interactive data viewer to see it in context.
              </p>
            )}
          </>
        )}

        {n && (
          <dl className="mt-5">
            <Row k="Publisher" v={n.publisher} />
            <Row k="Published" v={n.published.slice(0, 16).replace("T", " ")} />
            <Row k="Sentiment" v={n.sentiment} />
            <Row k="Materiality" v={n.materiality} />
            <Row k="Why it matters" v={n.why} />
            <a href={n.url} target="_blank" rel="noreferrer" className="mt-5 inline-flex rounded-lg bg-ink-900 px-4 py-2 text-sm font-medium text-white">
              Read the article ↗
            </a>
          </dl>
        )}

        {fl && (
          <dl className="mt-5">
            <Row k="Form" v={fl.form} />
            <Row k="Filed" v={fl.filed} />
            <Row k="Period" v={fl.reportDate} />
            <Row k="Description" v={fl.description} />
            <a href={fl.url} target="_blank" rel="noreferrer" className="mt-5 inline-flex rounded-lg bg-ink-900 px-4 py-2 text-sm font-medium text-white">
              Open on SEC EDGAR ↗
            </a>
          </dl>
        )}
      </aside>
    </div>
  );
}
