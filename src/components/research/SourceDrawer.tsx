"use client";
import { headlineTopic } from "@/lib/news/topics";
import { useRef, useEffect, useState } from "react";
import { formatFactValue } from "@/lib/facts";
import type { Fact, FilingRef, NewsItem } from "@/lib/types";
export interface Lookup {
  facts: Map<string, Fact>;
  news: Map<string, NewsItem>;
  filings: Map<string, FilingRef & { id: string }>;
}
export function SourceDrawer({ id, lookup, onClose }: { id: string; lookup: Lookup; onClose: () => void }) {
  const modal = useRef<HTMLDialogElement>(null),
    close = useRef<HTMLButtonElement>(null);
  const [trail, setTrail] = useState([id]),
    [copied, setCopied] = useState("");
  const current = trail.at(-1)!;
  useEffect(() => {
    const el = modal.current!,
      trigger = document.activeElement as HTMLElement;
    el.showModal();
    return () => {
      el.close();
      trigger?.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    close.current?.focus();
    if (modal.current) modal.current.scrollTop = 0;
  }, [current]);
  const f = lookup.facts.get(current),
    n = lookup.news.get(current),
    doc = lookup.filings.get(current);
  const link = f?.source.url ?? n?.url ?? doc?.url;
  const rows = f
    ? {
        Issuer: f.key.split(".")[0].replace("peer:", ""),
        Period: f.period,
        Start: f.source.start,
        End: f.source.end,
        Source: f.source.provider,
        Document: f.source.title,
        Filed: f.source.filed,
        Accession: f.source.accession,
        Concept: f.source.concept,
        Value: f.value + " " + f.unit,
        Formula: f.source.formula,
        Selection: f.source.selection,
      }
    : n
      ? {
          Publisher: n.publisher,
          Date: n.published,
          "Headline topic": headlineTopic(n.title),
          Sentiment: n.sentiment,
          "Model interpretation": n.why,
        }
      : { "Filing date": doc?.filed, Period: doc?.reportDate, Description: doc?.description };
  return (
    <dialog
      ref={modal}
      aria-labelledby="evidence-title"
      className="no-print m-0 ml-auto h-dvh max-h-none w-full max-w-md overflow-y-auto p-5 text-ink-900 shadow-xl backdrop:bg-ink-950/25"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.clientX < e.currentTarget.getBoundingClientRect().left) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const list = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("button,a[href],summary"));
        if (e.shiftKey && document.activeElement === list[0]) {
          e.preventDefault();
          list.at(-1)?.focus();
        }
        if (!e.shiftKey && document.activeElement === list.at(-1)) {
          e.preventDefault();
          list[0]?.focus();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="label">Source {current}</p>
        <button ref={close} className="btn" onClick={onClose}>
          Close
        </button>
      </div>
      {trail.length > 1 && (
        <button
          className="btn mt-3"
          onClick={() => {
            setCopied("");
            setTrail(trail.slice(0, -1));
          }}
        >
          ← Back to {lookup.facts.get(trail.at(-2)!)?.label}
        </button>
      )}
      <h2 id="evidence-title" className="mt-5 text-xl font-semibold">
        {f?.label ?? n?.title ?? doc?.form ?? "Source unavailable"}
      </h2>
      {f && <p className="my-3 font-mono text-2xl">{formatFactValue(f)}</p>}
      <dl className="my-4 divide-y divide-ink-100">
        {Object.entries(rows)
          .filter(([, v]) => v != null)
          .map(([key, value]) => (
            <div key={key} className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-2 py-2 text-sm">
              <dt className="text-ink-700">{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      {f?.source.inputs?.map((i) => {
        const operand = lookup.facts.get(i);
        return operand ? (
          <button
            key={i}
            className="mb-2 block w-full rounded-lg border border-ink-300 p-3 text-left text-sm hover:bg-accent-100"
            onClick={() => {
              setTrail([...trail, i]);
              setCopied("");
            }}
          >
            {operand.label} · <b>{formatFactValue(operand)}</b>
            <span className="block text-xs text-ink-700">
              {operand.key.split(".")[0]} · {operand.period} · {i} →
            </span>
          </button>
        ) : null;
      })}
      {f?.source.series && (
        <details>
          <summary>Daily inputs ({f.source.series.length})</summary>
          {f.source.series.map((p) => (
            <p className="font-mono text-xs" key={p.date}>
              {p.date} · {p.close}
            </p>
          ))}
        </details>
      )}
      {link?.startsWith("https://") ? (
        <a className="btn primary my-3" target="_blank" rel="noreferrer" href={link}>
          Open external reference ↗
        </a>
      ) : (
        !f?.source.inputs && (
          <p className="my-3 text-sm text-ink-700">Local sample or unconfirmed record. No external link.</p>
        )
      )}
      <button
        className="btn ml-1"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(JSON.stringify(f ?? n ?? doc, null, 2));
            setCopied("Copied");
          } catch {
            setCopied("Copy unavailable");
          }
        }}
      >
        Copy record
      </button>{" "}
      <span role="status">{copied}</span>
    </dialog>
  );
}
