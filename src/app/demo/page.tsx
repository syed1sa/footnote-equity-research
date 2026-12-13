import { ResearchRunner } from "@/components/research/ResearchRunner";

export const metadata = { title: "Demo report · Footnote" };

/** Runs the full pipeline live on the built-in test companies: no internet or keys needed. */
export default function DemoPage() {
  return (
    <>
      <div className="no-print border-b border-amber-200 bg-amber-50 px-5 py-2 text-center text-sm text-amber-900">
        Demo: Acme Analytics and its peers are made-up companies from the test suite, stored in the SEC&apos;s own data
        format. Their figures were chosen so every ratio can be checked by hand. The news ratings are illustrative.
      </div>
      <ResearchRunner ticker="ACME" demo />
    </>
  );
}
