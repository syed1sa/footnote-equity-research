"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

interface Suggestion {
  ticker: string;
  name: string;
  exchange?: string;
}

export function SearchBox({ autoFocus = false, size = "lg" }: { autoFocus?: boolean; size?: "lg" | "sm" }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    clearTimeout(timer.current);
    if (!q.trim()) {
      setItems([]);
      return;
    }
    timer.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        const body = await res.json();
        setItems(body.results ?? []);
        setActive(0);
      } catch {
        setItems([]);
      }
    }, 180);
  }, [q]);

  const go = (t: string) => {
    if (!t.trim()) return;
    setOpen(false);
    router.push(`/research/${encodeURIComponent(t.trim().toUpperCase())}`);
  };

  const big = size === "lg";
  return (
    <div className="relative w-full">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go(items[active]?.ticker ?? q);
        }}
        className={`flex items-center gap-2 rounded-xl border border-ink-300 bg-white shadow-sm focus-within:border-accent-500 focus-within:ring-4 focus-within:ring-accent-100 ${big ? "p-2" : "p-1"}`}
      >
        <svg className="ml-2 h-5 w-5 shrink-0 text-ink-500" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="9" cy="9" r="6" />
          <path d="m14 14 4 4" strokeLinecap="round" />
        </svg>
        <input
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, items.length - 1));
            if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          }}
          placeholder="Ticker or company name, e.g. NVDA or Microsoft"
          className={`w-full bg-transparent outline-none placeholder:text-ink-500 ${big ? "py-2 text-lg" : "py-1 text-sm"}`}
          aria-label="Company"
        />
        <button
          type="submit"
          className={`shrink-0 rounded-lg bg-ink-900 font-medium text-white transition hover:bg-ink-800 ${big ? "px-5 py-2.5 text-sm" : "px-3 py-1.5 text-xs"}`}
        >
          Run research
        </button>
      </form>
      {open && items.length > 0 && (
        <ul className="absolute z-20 mt-2 w-full overflow-hidden rounded-xl border border-ink-300 bg-white shadow-lg">
          {items.map((s, i) => (
            <li key={s.ticker}>
              <button
                type="button"
                onMouseDown={() => go(s.ticker)}
                onMouseEnter={() => setActive(i)}
                className={`flex w-full items-center justify-between px-4 py-2.5 text-left text-sm ${i === active ? "bg-ink-100" : ""}`}
              >
                <span>
                  <span className="mr-3 font-mono font-semibold">{s.ticker}</span>
                  <span className="text-ink-700">{s.name}</span>
                </span>
                <span className="text-xs text-ink-500">{s.exchange}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
