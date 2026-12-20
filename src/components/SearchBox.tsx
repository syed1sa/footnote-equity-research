"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Access } from "./Access";
type Match = { ticker: string; exchange: string; name: string; cik: string };
export function SearchBox({ allowAI = false }: { allowAI?: boolean }) {
  const [ai, setAi] = useState(false);
  const router = useRouter();
  const [q, setQ] = useState(""),
    [matches, setMatches] = useState<Match[]>([]),
    [idx, setIdx] = useState(-1);
  const [message, setMessage] = useState(""),
    [login, setLogin] = useState(false),
    [attempt, setAttempt] = useState(0);
  const version = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  function clear() {
    version.current++;
    setIdx(-1);
    setMatches([]);
    setMessage("");
    setLogin(false);
  }
  useEffect(() => {
    if (!q.trim()) return;
    const versionAtStart = version.current;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/search?q=" + encodeURIComponent(q.trim()), {
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15000)]),
        });
        const { results, error } = await response.json();
        if (version.current !== versionAtStart || ctrl.signal.aborted) return;
        if (response.status === 401) {
          setMessage("");
          setLogin(true);
          return;
        }
        if (!response.ok) {
          setMessage(error ?? "Search unavailable.");
          return;
        }
        setMatches(results);
        setMessage(
          results.length ? results.length + " matches. Select a company to open it." : "No matching issuer.",
        );
      } catch {
        if (!ctrl.signal.aborted && version.current === versionAtStart)
          setMessage("Company search unavailable. Try again.");
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, attempt]);
  function choose(m: Match) {
    clear();
    router.push("/research/" + encodeURIComponent(m.ticker) + (ai ? "?ai=on" : ""));
  }
  return (
    <div className="relative text-left">
      <form
        className="flex rounded-xl border border-ink-300 bg-white p-1.5 focus-within:border-accent-600"
        onSubmit={(e) => {
          e.preventDefault();
          const selected = matches[idx] ?? matches.find((m) => m.ticker === q.trim().toUpperCase());
          if (selected) choose(selected);
          else if (!matches.length) {
            setMessage("Searching…");
            setAttempt((n) => n + 1);
          } else setMessage("Select the issuer and share class first.");
        }}
      >
        <input
          className="min-w-0 flex-1 rounded-md px-3 text-base"
          ref={input}
          required
          maxLength={80}
          placeholder="Company or ticker"
          aria-label="Company or ticker"
          autoComplete="off"
          role="combobox"
          aria-expanded={!!matches.length}
          aria-controls="issuers"
          aria-activedescendant={idx >= 0 ? "match-" + idx : undefined}
          aria-autocomplete="list"
          value={q}
          onChange={(e) => {
            clear();
            setQ(e.target.value);
            if (e.target.value.trim()) setMessage("Searching…");
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              clear();
            }
            if (matches.length && ["ArrowUp", "ArrowDown"].includes(e.key)) {
              e.preventDefault();
              setIdx((i) =>
                i < 0
                  ? e.key === "ArrowDown"
                    ? 0
                    : matches.length - 1
                  : (matches.length + i + (e.key === "ArrowDown" ? 1 : -1)) % matches.length,
              );
            }
          }}
        />
        <button className="btn primary">Search</button>
      </form>
      {allowAI && (
        <label className="mt-3 flex items-start gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} className="mt-1" />
          <span>
            <b>AI-assisted report</b> · Send the ticker, public figures and headlines to NVIDIA Nemotron
            through Vercel for sorting and news labels. The free provider may retain inputs. Calculations stay
            in Footnote.
          </span>
        </label>
      )}
      <p className="mt-2 text-sm text-ink-700" role="status">
        {message}
      </p>
      {login && (
        <Access
          onSuccess={() => {
            setLogin(false);
            setAttempt((n) => n + 1);
            input.current?.focus();
          }}
        />
      )}
      <ul
        role="listbox"
        id="issuers"
        aria-label="Matching issuers"
        hidden={!matches.length}
        className="card mt-2 divide-y divide-ink-100"
      >
        {matches.map((m, i) => (
          <li
            key={m.ticker}
            id={"match-" + i}
            role="option"
            aria-selected={i === idx}
            className={
              "cursor-pointer px-4 py-3 text-sm hover:bg-ink-100 " + (idx === i ? "bg-accent-100" : "")
            }
            onClick={() => choose(m)}
          >
            <b>{m.ticker}</b> · {m.name}
            <span className="block text-xs text-ink-700">
              {m.exchange} · CIK {m.cik}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
