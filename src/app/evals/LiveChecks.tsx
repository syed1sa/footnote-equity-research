"use client";

import { useState } from "react";

interface Live {
  generatedAt: string | null;
  checks: { ticker: string; check: string; status: string; detail: string }[];
  summary: { check: string; pass: number; fail: number; na: number }[];
}

export function LiveChecks({ initial }: { initial: Live }) {
  const [data, setData] = useState<Live>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  const run = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      const res = await fetch("/api/evals/live", { method: "POST", headers: { "x-access-code": localStorage.getItem("accessCode") ?? "" } });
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
            For a panel of large companies, the app extracts figures from SEC XBRL and tests identities that must hold:
            assets equal liabilities plus equity, gross profit equals revenue minus cost of revenue, three quarters add up
            to the nine-month total, and net income over diluted shares is close to reported diluted EPS.
          </p>
        </div>
        <button onClick={run} disabled={busy} className="rounded-lg bg-ink-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {busy ? "Running…" : "Run live checks"}
        </button>
      </div>
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
      {data.generatedAt ? (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.summary.map((s) => (
              <div key={s.check} className="rounded-lg border border-ink-100 p-4">
                <p className="text-xs text-ink-700">{s.check}</p>
                <p className="num mt-1 text-2xl font-semibold">
                  {s.pass}<span className="text-sm text-ink-500"> / {s.pass + s.fail} pass</span>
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
                    <th key={n} className="py-2 pr-3 font-medium">{n}</th>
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
                        <td key={n} className={`py-1.5 pr-3 ${c?.status === "pass" ? "text-emerald-700" : c?.status === "fail" ? "text-red-700" : "text-ink-500"}`}>
                          {c ? `${c.status === "n/a" ? "n/a" : c.status === "pass" ? "✓" : "✗"} ${c.detail}` : "–"}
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
        <p className="mt-4 text-sm text-ink-500">Not run yet on this deployment. Press the button, or run <code className="font-mono">npm run eval:live</code>.</p>
      )}
    </div>
  );
}
