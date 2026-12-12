import { ReportView } from "@/components/research/ReportView";
import { fixtureSources } from "@/lib/evals/fixtures";
import { runResearch } from "@/lib/pipeline";

export const metadata = { title: "Demo report · Footnote" };
export const dynamic = "force-dynamic";

/** A full report built from the offline test company, with no network or AI key needed. */
export default async function DemoPage() {
  const report = await runResearch("ACME", () => {}, { sources: fixtureSources, useLlm: false, peerTickers: ["BETA"] });
  return (
    <>
      <div className="no-print border-b border-amber-200 bg-amber-50 px-5 py-2 text-center text-sm text-amber-900">
        Demo: Acme Analytics is a made-up company from the test suite. Its figures were chosen so every ratio can be checked by hand.
      </div>
      <ReportView report={report} />
    </>
  );
}
