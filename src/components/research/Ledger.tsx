"use client";
import { useState, useMemo } from "react";
import { formatFactValue } from "@/lib/facts";
import type { Fact } from "@/lib/types";
// Preserve the filing's exact digits, including any fractional precision.
function displayAmount(f: Fact) {
  const text = formatFactValue(f);
  if (f.unit !== "text" || !f.key.includes(".original.")) return text;
  return text.replace(/^([A-Z]{3} -?)(\d{4,18})(?=\.|$)/, (_, unit, digits: string) =>
    unit + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ","),
  );
}

export function Ledger({ facts, onCite }: { facts: Fact[]; onCite: (id: string) => void }) {
  const [q, setQ] = useState(""),
    [filter, setFilter] = useState("all"),
    [limit, setLimit] = useState(20);
  const rows = useMemo(
    () =>
      facts
        .filter((f) => {
          if (filter === "peers" ? !f.key.startsWith("peer:") : filter !== "all" && f.source.kind !== filter)
            return false;
          const terms = [f.id, f.key, f.label, f.source.concept, f.period, f.source.end].join(" ").toLowerCase();
          return q
            .trim()
            .toLowerCase()
            .split(/\s+/)
            .every((w) => terms.includes(w));
        })
        .sort(
          (a, b) =>
            Number(a.key.startsWith("peer:")) - Number(b.key.startsWith("peer:")) ||
            (b.source.end ?? b.period ?? "")
              .replace("FY", "")
              .localeCompare((a.source.end ?? a.period ?? "").replace("FY", "")),
        ),
    [facts, q, filter],
  );
  return (
    <section id="ledger" className="card p-5">
      <h2 className="text-xl font-semibold">Evidence ledger</h2>
      <div className="no-print my-4 flex flex-wrap gap-2">
        <input
          aria-label="Search evidence"
          placeholder="Search metric, year, concept or ID"
          type="search"
          className="min-w-0 flex-1 basis-60 rounded-lg border border-ink-300 px-3 py-2"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setLimit(20);
          }}
        />
        <select
          className="rounded-lg border border-ink-300 px-3 py-2"
          aria-label="Source type"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(20);
          }}
        >
          <option value="all">All sources</option>
          <option value="sec-xbrl">Statements</option>
          <option value="computed">Calculated</option>
          <option value="market-data">Market</option>
          <option value="peers">Peers</option>
        </select>
      </div>
      <p className="text-sm text-ink-700" role="status">
        {Math.min(limit, rows.length)} of {rows.length} matching facts · {facts.length} total
      </p>
      <div className="my-3 divide-y divide-ink-100">
        {rows.slice(0, limit).map((f) => (
          <button
            onClick={() => onCite(f.id)}
            key={f.id}
            className="grid w-full grid-cols-[3rem_minmax(0,1fr)_minmax(4rem,25%)] gap-2 py-3 text-left text-sm hover:bg-ink-100"
          >
            <span className="font-mono text-xs text-accent-600">{f.id}</span>
            <span className={f.unit === "text" ? "col-span-2 md:col-span-1" : undefined}>
              {f.label}
              <small className="block text-ink-700">
                {f.key.split(".")[0]} · {f.period} · {f.source.provider}
              </small>
            </span>
            <span
              className={f.unit === "text"
                ? "col-span-2 col-start-2 font-medium md:col-auto md:text-right"
                : "text-right font-medium"}
            >
              {displayAmount(f)}
            </span>
          </button>
        ))}
      </div>
      {rows.length > limit && (
        <button className="btn no-print" onClick={() => setLimit((n) => n + 40)}>
          Show next {Math.min(rows.length - limit, 40)}
        </button>
      )}
      {limit > 20 && (
        <button className="btn no-print" onClick={() => setLimit(20)}>
          Show fewer
        </button>
      )}
    </section>
  );
}
