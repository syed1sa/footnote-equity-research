"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentId, PipelineEvent, ResearchReport } from "@/lib/types";
import { AGENT_ORDER, AgentPanel, type AgentState } from "./AgentPanel";
import { ReportView } from "./ReportView";

const fresh = () => Object.fromEntries(AGENT_ORDER.map((a) => [a.id, { status: "waiting", logs: [] }])) as unknown as Record<AgentId, AgentState>;

export function ResearchRunner({ ticker, demo = false }: { ticker: string; demo?: boolean }) {
  const [agents, setAgents] = useState(fresh);
  const [report, setReport] = useState<ResearchReport>();
  const [error, setError] = useState<string>();
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const started = useRef(false);

  const run = useCallback(async () => {
    setAgents(fresh());
    setReport(undefined);
    setError(undefined);
    setNeedCode(false);
    const t0 = Date.now();
    const tick = setInterval(() => setElapsed(Date.now() - t0), 200);
    try {
      const res = await fetch("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-access-code": localStorage.getItem("accessCode") ?? "" },
        body: JSON.stringify(demo ? { demo: true } : { query: ticker }),
      });
      if (res.status === 401) {
        setNeedCode(true);
        return;
      }
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? `Request failed (${res.status}).`);
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const e = JSON.parse(line) as PipelineEvent;
          if (e.type === "agent")
            setAgents((s) => ({ ...s, [e.agent]: { ...s[e.agent], status: e.status, message: e.message, ms: e.ms } }));
          else if (e.type === "log") setAgents((s) => ({ ...s, [e.agent]: { ...s[e.agent], logs: [...s[e.agent].logs, e.message] } }));
          else if (e.type === "result") setReport(e.report);
          else if (e.type === "error") setError(e.message);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      clearInterval(tick);
    }
  }, [ticker, demo]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    run();
  }, [run]);

  if (report) return <ReportView report={report} agents={agents} onRerun={run} />;

  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-5 py-10 md:grid-cols-[1fr_320px]">
      <div className="card p-6">
        <div className="flex items-baseline justify-between">
          <div>
            <p className="label">Researching</p>
            <h1 className="mt-1 font-mono text-3xl font-semibold">{ticker}</h1>
          </div>
          <span className="num font-mono text-sm text-ink-500">{(elapsed / 1000).toFixed(1)}s</span>
        </div>
        <div className="mt-6">
          <AgentPanel agents={agents} />
        </div>
      </div>
      <aside className="space-y-4">
        {needCode ? (
          <form
            className="card p-5"
            onSubmit={(e) => {
              e.preventDefault();
              localStorage.setItem("accessCode", code);
              run();
            }}
          >
            <p className="font-semibold">Access code needed</p>
            <p className="mt-1 text-sm text-ink-700">This deployment is private. Enter the code you were given.</p>
            <input value={code} onChange={(e) => setCode(e.target.value)} type="password" className="mt-3 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm" />
            <button className="mt-3 w-full rounded-lg bg-ink-900 py-2 text-sm font-medium text-white">Continue</button>
          </form>
        ) : error ? (
          <div className="card border-red-200 p-5">
            <p className="font-semibold text-red-700">The research could not finish</p>
            <p className="mt-1 text-sm text-ink-700">{error}</p>
            <button onClick={run} className="mt-4 rounded-lg border border-ink-300 px-3 py-1.5 text-sm hover:bg-ink-100">
              Try again
            </button>
          </div>
        ) : (
          <div className="card p-5 text-sm leading-relaxed text-ink-700">
            <p className="font-semibold text-ink-900">What is happening</p>
            <p className="mt-2">
              The agents are pulling primary data from SEC EDGAR and market sources. Every number they find goes into a
              numbered ledger. The writer can only cite from that ledger, and the fact-checker reads the draft back
              against it.
            </p>
            <p className="mt-2">A full report usually takes under two minutes.</p>
          </div>
        )}
      </aside>
    </div>
  );
}
