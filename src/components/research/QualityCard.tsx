"use client";

import { formatFactValue } from "@/lib/facts";
import type { QualityResult } from "@/lib/finance/quality";
import type { Fact } from "@/lib/types";

/** Piotroski F-score checklist plus the accruals ratio and cash conversion. */
export function QualityCard({
  q,
  facts,
  onCite,
}: {
  q: QualityResult;
  facts: Map<string, Fact>;
  onCite: (id: string) => void;
}) {
  const groups = ["Profitability", "Leverage and liquidity", "Operating efficiency"] as const;
  const accruals = q.accrualsFactId ? facts.get(q.accrualsFactId) : undefined;
  const conv = q.cashConversionFactId ? facts.get(q.cashConversionFactId) : undefined;
  const scored = Boolean(q.scoreFactId);
  const tone = !scored
    ? "text-ink-500"
    : q.passed >= 7
      ? "text-emerald-600"
      : q.passed >= 4
        ? "text-amber-600"
        : "text-red-600";

  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="label">Adapted quality checklist · FY{q.fy}</p>
        <p className="text-xs text-ink-500">
          Uses year-end assets and a diluted-share proxy. {q.available} run · {q.tests.length - q.available}{" "}
          unavailable.
        </p>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-6">
        <div>
          <span className={`num text-4xl font-semibold ${tone}`}>{scored ? q.passed : "n/a"}</span>
          <span className="text-sm text-ink-500"> / {q.available} tests</span>
          {q.scoreFactId && (
            <button className="cite ml-2" onClick={() => onCite(q.scoreFactId!)}>
              {q.scoreFactId}
            </button>
          )}
          {!scored && <p className="text-xs text-ink-500">Only a complete checklist receives a total.</p>}
        </div>
        {accruals && (
          <div>
            <p className="label">Accruals ratio</p>
            <p className="num text-lg font-semibold">
              {formatFactValue(accruals)}{" "}
              <button className="cite" onClick={() => onCite(accruals.id)}>
                {accruals.id}
              </button>
            </p>
          </div>
        )}
        {conv && (
          <div>
            <p className="label">Cash conversion</p>
            <p className="num text-lg font-semibold">
              {formatFactValue(conv)}{" "}
              <button className="cite" onClick={() => onCite(conv.id)}>
                {conv.id}
              </button>
            </p>
          </div>
        )}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        {groups.map((g) => (
          <div key={g}>
            <p className="text-xs font-semibold text-ink-700">{g}</p>
            <ul className="mt-1.5 space-y-1.5">
              {q.tests
                .filter((t) => t.group === g)
                .map((t) => (
                  <li key={t.key} className="flex gap-2 text-xs">
                    <span
                      className={`mt-[1px] inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                        t.pass === undefined
                          ? "bg-ink-100 text-ink-500"
                          : t.pass
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-red-100 text-red-700"
                      }`}
                      aria-label={t.pass === undefined ? "no data" : t.pass ? "pass" : "fail"}
                    >
                      {t.pass === undefined ? "?" : t.pass ? "✓" : "✕"}
                    </span>
                    <span className="min-w-0">
                      <span className="text-ink-800">{t.label}</span>
                      <span className="num block text-ink-500">
                        {t.detail}
                        {t.factIds.map((id) => (
                          <button key={id} className="cite ml-1" onClick={() => onCite(id)}>
                            {id}
                          </button>
                        ))}
                      </span>
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
