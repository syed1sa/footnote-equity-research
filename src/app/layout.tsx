import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Footnote · AI equity research with every figure cited",
  description: "Name a company. A team of AI agents reads its SEC filings, prices, news and peers, then writes a research note where every figure is cited and fact-checked.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <header className="no-print sticky top-0 z-30 border-b border-ink-300/60 bg-white/85 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-5">
            <Link href="/" className="flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-md bg-ink-900 font-mono text-sm font-bold text-white">f¹</span>
              <span className="text-[15px] font-semibold tracking-tight">Footnote</span>
              <span className="hidden rounded-full border border-ink-300 px-2 py-0.5 text-[10px] font-medium text-ink-500 sm:inline">Equity research</span>
            </Link>
            <nav className="flex items-center gap-5 text-sm text-ink-700">
              <Link href="/demo" className="hover:text-ink-950">Demo</Link>
              <Link href="/how-it-works" className="hover:text-ink-950">How it works</Link>
              <Link href="/evals" className="hover:text-ink-950">Accuracy</Link>
            </nav>
          </div>
        </header>
        <main>{children}</main>
        <footer className="no-print mx-auto mt-16 max-w-7xl px-5 pb-10 text-xs leading-relaxed text-ink-500">
          Data from SEC EDGAR and public market and news sources. Research notes are generated automatically for
          information and education. They are not investment advice and may contain errors; check the cited sources.
        </footer>
      </body>
    </html>
  );
}
