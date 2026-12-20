import type { Metadata } from "next";
import { ResearchRunner } from "@/components/research/ResearchRunner";

type Props = { params: Promise<{ ticker: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { ticker } = await params;
  return { title: `${decodeURIComponent(ticker).toUpperCase()} research · Footnote` };
}

export default async function ResearchPage({ params }: Props) {
  const { ticker } = await params;
  return <ResearchRunner key={ticker} ticker={decodeURIComponent(ticker).toUpperCase()} />;
}
