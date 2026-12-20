"use client";

import { Access } from "@/components/Access";
import { useState } from "react";

interface Live {
  generatedAt: string | null;
  requested?: string[];
  tested?: number;
  complete?: boolean;
  checks: { ticker: string; check: string; status: string; detail: string }[];
  summary: { check: string; pass: number; fail: number; na: number; untested?: number }[];
}

export function LiveChecks() {
  const [data, setData] = useState<Live>({ generatedAt: null, checks: [], summary: [] });
  const [login, setLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  const run = async () => {
    setLogin(false);
    setBusy(true);
    setErr(undefined);
    try {
      const res = await fetch("/api/evals/live", { method: "POST", signal: AbortSignal.timeout(116000) });
      if (res.status === 401) {
        setLogin(true);
        return;
      }
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `Failed (${res.status})`);
      setData(body);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const tickers = [...new Set(data.checks.map((c) => c.ticker))];
  const names = data.summary.map((s) => s.check);

  return (
    <div className="card mt-10 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">Live accounting checks on real SEC data</h2>
          <p className="mt-1 max-w-2xl text-sm text-ink-700">
            For 12 issuers, compare reported totals with their components, check consecutive revenue quarters
            and compare diluted EPS with a simple income-per-share estimate. Where a filing lacks the
            necessary tags, we show the gap and run a separate check of operating income, pretax income or
            basic EPS when available.
          </p>
        </div>
        <button
          onClick={run}
          disabled={busy}
          className="rounded-lg bg-ink-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? "Running…" : "Run live checks"}
        </button>
      </div>
      {login && <Access onSuccess={run} />}
      {err && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {err}
        </p>
      )}
      {!login &&
        (data.generatedAt ? (
          <>
            <p role="status">
              {data.tested} of {data.requested?.length} issuers tested ·{" "}
              {data.complete ? "Complete" : "Review incomplete or failed checks"}
            </p>
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {data.summary.map((s) => (
                <div key={s.check} className="rounded-lg border border-ink-100 p-4">
                  <p className="text-xs text-ink-700">{s.check}</p>
                  <p className="num mt-1 text-2xl font-semibold">
                    {s.pass}
                    <span className="text-sm text-ink-500"> / {s.pass + s.fail} pass</span>
                  </p>
                  <p>
                    {s.untested ?? 0} untested · {s.fail} failed
                  </p>
                  {s.na > 0 && <p className="text-xs text-ink-500">{s.na} not applicable</p>}
                </div>
              ))}
            </div>
            <div className="mt-5 overflow-x-auto">
              <table className="num w-full text-xs">
                <thead>
                  <tr className="text-left text-ink-500">
                    <th className="py-2 pr-3 font-medium">Ticker</th>
                    {names.map((n) => (
                      <th key={n} className="py-2 pr-3 font-medium">
                        {n}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tickers.map((t) => (
                    <tr key={t} className="border-t border-ink-100">
                      <td className="py-1.5 pr-3 font-mono font-semibold">{t}</td>
                      {names.map((n) => {
                        const c = data.checks.find((x) => x.ticker === t && x.check === n);
                        return (
                          <td
                            key={n}
                            className={`py-1.5 pr-3 ${c?.status === "pass" ? "text-emerald-700" : c?.status === "fail" ? "text-red-700" : "text-ink-500"}`}
                          >
                            {c
                              ? `${c.status === "n/a" ? "n/a" : c.status === "untested" ? "Untested" : c.status === "pass" ? "✓" : "✗"} ${c.detail}`
                              : "–"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-ink-500">Last run {new Date(data.generatedAt).toUTCString()}.</p>
          </>
        ) : (
          <p className="mt-4 text-sm text-ink-500">
            No results in this tab. A live run requires private access. The command-line check saves a
            separate JSON file.
          </p>
        ))}
    </div>
  );
}
