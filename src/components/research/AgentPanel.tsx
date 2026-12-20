"use client";

import type { AgentId } from "@/lib/types";

export interface AgentState {
  status: "waiting" | "running" | "done" | "skipped" | "error";
  message?: string;
  ms?: number;
  logs: string[];
}

export const AGENT_ORDER: { id: AgentId; name: string; role: string }[] = [
  { id: "resolver", name: "Resolver", role: "Finds the company in the SEC register" },
  { id: "filings", name: "Filings", role: "Reads XBRL statements from 10-K and 10-Q" },
  { id: "market", name: "Market", role: "Loads daily prices" },
  { id: "news", name: "News", role: "Collects and triages headlines" },
  { id: "financials", name: "Financials", role: "Computes ratios and multiples in code" },
  { id: "peers", name: "Peers", role: "Builds the comparable set" },
  { id: "writer", name: "Writer", role: "Builds observations from the ledger" },
  { id: "checker", name: "Fact-checker", role: "Compares rendered claims with ledger entries" },
];

function Dot({ s }: { s: AgentState["status"] }) {
  if (s === "running")
    return (
      <span className="relative flex h-2.5 w-2.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent-500 opacity-60" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-accent-500" />
      </span>
    );
  const color =
    s === "done"
      ? "bg-emerald-500"
      : s === "error"
        ? "bg-red-500"
        : s === "skipped"
          ? "bg-amber-400"
          : "bg-ink-300";
  return <span className={`inline-flex h-2.5 w-2.5 rounded-full ${color}`} />;
}

export function AgentPanel({
  agents,
  compact = false,
}: {
  agents: Record<AgentId, AgentState>;
  compact?: boolean;
}) {
  return (
    <ol className="space-y-1">
      {AGENT_ORDER.map((a) => {
        const st = agents[a.id];
        return (
          <li key={a.id} className={`rounded-lg px-3 py-2.5 ${st.status === "running" ? "bg-accent-100/50" : ""}`}>
            <div className="flex items-center gap-3">
              <Dot s={st.status} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold">{a.name}</p>
                  {st.ms !== undefined && (
                    <span className="num font-mono text-[11px] text-ink-500">{(st.ms / 1000).toFixed(1)}s</span>
                  )}
                </div>
                <p className={`text-xs ${st.status === "error" ? "text-red-600" : "text-ink-500"}`}>
                  {st.message ?? a.role}
                </p>
              </div>
            </div>
            {!compact && st.logs.length > 0 && (
              <ul className="ml-[22px] mt-1.5 space-y-0.5 border-l border-ink-300/70 pl-3">
                {st.logs.slice(-4).map((l, i) => (
                  <li key={i} className="font-mono text-[11px] leading-relaxed text-ink-700">
                    {l}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}
