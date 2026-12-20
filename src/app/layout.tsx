import type { Metadata } from "next";
import { SignOut } from "@/components/Access";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Footnote · Equity research",
  description: "Explore financial statements, calculations and supporting evidence.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <header className="no-print sticky top-0 z-30 border-b border-ink-300/60 bg-white/85 backdrop-blur">
          <div className="mx-auto flex min-h-14 flex-wrap gap-2 max-w-7xl items-center justify-between px-3 py-2 sm:px-5">
            <Link href="/" className="flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-md bg-ink-900 font-mono text-sm font-bold text-white">
                f¹
              </span>
              <span className="text-[15px] font-semibold tracking-tight">Footnote</span>
              <span className="hidden rounded-full border border-ink-300 px-2 py-0.5 text-[10px] font-medium text-ink-500 sm:inline">
                Equity research
              </span>
            </Link>
            <nav className="flex flex-wrap items-center gap-2 sm:gap-5 text-sm text-ink-700">
              <Link href="/demo" className="hover:text-ink-950">
                Demo
              </Link>
              <Link href="/how-it-works" className="hover:text-ink-950">
                How it works
              </Link>
              <Link href="/evals" className="hover:text-ink-950">
                Tests
              </Link>
              <SignOut />
            </nav>
          </div>
        </header>
        <main>{children}</main>
        <footer className="no-print mx-auto mt-16 max-w-7xl px-5 pb-10 text-xs leading-relaxed text-ink-500">
          Data from SEC EDGAR and public market and news sources. Research notes are generated automatically for
          information and education. They are not investment advice and may contain errors. Check the cited
          sources.
        </footer>
      </body>
    </html>
  );
}
