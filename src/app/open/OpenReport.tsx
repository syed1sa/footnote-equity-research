"use client";

import { useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
const ReportView = dynamic(() => import("@/components/research/ReportView").then((m) => m.ReportView));
import type { ResearchReport } from "@/lib/types";

const subscribe = () => () => {};
/** Opens a report saved with the JSON button, without running the agents again. */
export function OpenReport() {
  // Do not offer a file picker until its local change handler is attached.
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const [report, setReport] = useState<ResearchReport>();
  const [error, setError] = useState<string>();

  const load = async (file: File) => {
    setError(undefined);
    try {
      const { importReport, maxBytes } = await import("@/lib/import");
      if (file.size > maxBytes) throw Error("Choose a report smaller than 5 MB.");
      setReport(importReport(JSON.parse(await file.text())));
    } catch (e) {
      setError(e instanceof SyntaxError ? "Invalid JSON. Choose a Footnote export." : (e as Error).message);
    }
  };

  if (report) return <ReportView report={report} />;
  return (
    <div className="mx-auto max-w-xl px-5 py-16">
      <div className="card p-8 text-center">
        <h1 className="text-xl font-semibold">Open a saved report</h1>
        <p className="mt-2 text-sm text-ink-700">
          Choose a report you downloaded with the JSON button. Claims are checked locally against the saved
          ledger. The original sources remain unconfirmed.
        </p>
        <label className="mt-6 inline-block w-full max-w-xs cursor-pointer rounded-lg bg-ink-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-ink-800">
          {ready ? "Choose a file" : "Preparing file reader…"}
          <input
            disabled={!ready}
            type="file"
            accept="application/json,.json"
            className="mt-2 block w-full min-w-0 text-xs"
            onChange={(e) => e.target.files?.[0] && load(e.target.files[0])}
          />
        </label>
        {error && (
          <p role="alert" className="mt-4 break-words text-sm text-red-600">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
