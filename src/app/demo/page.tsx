import { ResearchRunner } from "@/components/research/ResearchRunner";

export const metadata = { title: "Demo report · Footnote" };

/** Runs the full pipeline live on the built-in test companies: no internet or keys needed. */
export default function DemoPage() {
  return (
    <>
      <ResearchRunner ticker="ACME" demo />
    </>
  );
}
