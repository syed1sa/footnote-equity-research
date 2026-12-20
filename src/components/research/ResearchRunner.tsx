"use client";
import { useEffect, useState, useRef } from "react";
import dynamic from "next/dynamic";
import type { AgentId, ResearchReport } from "@/lib/types";
import { AGENT_ORDER, AgentPanel, type AgentState } from "./AgentPanel";
import { Access } from "../Access";
import { readReport } from "@/lib/stream";
const ReportView = dynamic(() => import("./ReportView").then((m) => m.ReportView), {
  loading: () => (
    <p className="p-8" role="status">
      Opening the report…
    </p>
  ),
});
const fresh = () =>
  Object.fromEntries(AGENT_ORDER.map((a) => [a.id, { status: "waiting", logs: [] }])) as unknown as Record<
    AgentId,
    AgentState
  >;
export function ResearchRunner({ ticker, demo = false }: { ticker: string; demo?: boolean }) {
  const [agents, setAgents] = useState(fresh),
    [attempt, setAttempt] = useState(0);
  const [report, setReport] = useState<ResearchReport>(),
    [error, setError] = useState(""),
    [needCode, setNeedCode] = useState(false);
  const cancel = useRef<AbortController | null>(null);
  function retry() {
    setError("");
    setReport(undefined);
    setAgents(fresh());
    setNeedCode(false);
    setAttempt((v) => v + 1);
  }
  useEffect(() => {
    const ctrl = new AbortController();
    cancel.current = ctrl;
    const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(255000)]);
    let current = true;
    const start = async () => {
      try {
        const res = await fetch("/api/research", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            demo
              ? { demo: true }
              : { query: ticker, ai: new URLSearchParams(window.location.search).get("ai") === "on" },
          ),
          signal,
        });
        if (!current) return;
        if (res.status === 401) {
          setNeedCode(true);
          return;
        }
        if (!res.ok || !res.body) throw Error((await res.json()).error ?? "Research unavailable.");
        const result = await readReport(
          res.body,
          (e) => {
            if (!current || signal.aborted) return;
            if (e.type === "agent")
              setAgents((s) => ({
                ...s,
                [e.agent]: { ...s[e.agent], status: e.status, message: e.message, ms: e.ms },
              }));
            if (e.type === "log")
              setAgents((s) => ({
                ...s,
                [e.agent]: { ...s[e.agent], logs: [...s[e.agent].logs, e.message] },
              }));
          },
          signal,
        );
        if (current && !signal.aborted) setReport(result);
      } catch (err) {
        if (current)
          setError(
            ctrl.signal.aborted
              ? "Run cancelled."
              : signal.aborted
                ? "Time limit reached."
                : (err as Error).message,
          );
      }
    };
    const timer = setTimeout(start, 0);
    return () => {
      current = false;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [ticker, demo, attempt]);
  if (report) return <ReportView report={report} agents={agents} onRerun={retry} />;
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 aria-live="polite" className="mb-5 text-2xl font-semibold">
        {needCode
          ? "Sign in"
          : error
            ? "Research stopped"
            : demo
              ? "Preparing the fictional demo"
              : "Researching"}{" "}
        · {ticker}
      </h1>
      {needCode ? (
        <Access onSuccess={retry} />
      ) : error ? (
        <div className="card p-6">
          <p role="alert">{error}</p>
          <button className="btn mt-4" onClick={retry}>
            Try again
          </button>
        </div>
      ) : (
        <div className="card p-5">
          <AgentPanel agents={agents} />
          <button
            className="btn mt-3"
            onClick={() => {
              cancel.current?.abort();
              setError("Run cancelled.");
            }}
          >
            Cancel run
          </button>
        </div>
      )}
    </div>
  );
}
