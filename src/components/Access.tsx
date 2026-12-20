"use client";
import { useState, useEffect } from "react";
export function Access({ onSuccess }: { onSuccess: () => void }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="card p-5 text-left"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget,
          code = new FormData(form).get("code");
        form.reset();
        setBusy(true);
        setError("");
        try {
          const r = await fetch("/api/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code }),
          });
          if (!r.ok) {
            setError((await r.json()).error);
            return;
          }
          window.dispatchEvent(new Event("sessionchange"));
          onSuccess();
        } catch {
          setError("Unable to connect. Try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block font-semibold">
        Access code
        <input
          name="code"
          type="password"
          required
          maxLength={500}
          autoComplete="off"
          className="mt-2 block w-full rounded-lg border border-ink-300 px-3 py-2"
        />
      </label>
      <p className="my-2 text-sm text-ink-700">Live research is private. Access expires after one hour.</p>
      {error && (
        <p role="alert" className="mb-2 text-red-700">
          {error}
        </p>
      )}
      <button disabled={busy} className="btn primary">
        {busy ? "Checking…" : "Continue"}
      </button>
    </form>
  );
}
export function SignOut() {
  const [active, setActive] = useState(false),
    [error, setError] = useState(false);
  useEffect(() => {
    try {
      localStorage.removeItem("accessCode");
    } catch {}
    const refresh = () => {
      fetch("/api/session", { cache: "no-store" })
        .then((r) => r.json())
        .then((r) => setActive(r.authenticated))
        .catch(() => setActive(false));
    };
    refresh();
    window.addEventListener("sessionchange", refresh);
    return () => window.removeEventListener("sessionchange", refresh);
  }, []);
  return active ? (
    <button
      onClick={async () => {
        const ok = await fetch("/api/session", { method: "DELETE" })
          .then((r) => r.ok)
          .catch(() => false);
        if (ok) window.location.assign("/");
        else setError(true);
      }}
    >
      {error ? "Retry sign out" : "Sign out"}
    </button>
  ) : null;
}
