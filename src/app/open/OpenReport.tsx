"use client";

import { useState } from "react";
import { ReportView } from "@/components/research/ReportView";
import type { ResearchReport } from "@/lib/types";

/** Opens a report saved with the JSON button, without running the agents again. */
export function OpenReport() {
  const [report, setReport] = useState<ResearchReport>();
  const [error, setError] = useState<string>();

  const load = async (file: File) => {
    setError(undefined);
    try {
      const r = JSON.parse(await file.text()) as ResearchReport;
      if (!r?.profile?.ticker || !Array.isArray(r.facts) || !r.note) throw new Error("This file is not a Footnote report.");
      setReport({ ...r, quarters: r.quarters ?? [], filings: r.filings ?? [] });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (report) return <ReportView report={report} />;
  return (
    <div className="mx-auto max-w-xl px-5 py-16">
      <div className="card p-8 text-center">
        <h1 className="text-xl font-semibold">Open a saved report</h1>
        <p className="mt-2 text-sm text-ink-700">Choose a report you downloaded with the JSON button. It opens here exactly as it was, with every citation, and nothing is sent anywhere.</p>
        <label className="mt-6 inline-block cursor-pointer rounded-lg bg-ink-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-ink-800">
          Choose a file
          <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
        </label>
        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      </div>
    </div>
  );
}
