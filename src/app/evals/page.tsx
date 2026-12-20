import evals from "@/data/eval-results.json";
import { LiveChecks } from "./LiveChecks";

export const metadata = { title: "Test results · Footnote" };

export default function EvalsPage() {
  const pct = Math.round((evals.totals.passed / evals.totals.cases) * 100);
  return (
    <div className="mx-auto max-w-6xl px-5 py-12">
      <p className="label">Test results</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">What the tests cover</h1>
      <p className="mt-3 max-w-3xl leading-relaxed text-ink-700">
        Offline tests cover extraction, arithmetic and deliberately changed claims. Live checks compare values from
        SEC statements. Neither provides an independent accuracy estimate for another report.
      </p>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="card p-6">
          <p className="label">Offline test cases</p>
          <p className="num mt-2 text-4xl font-semibold">
            {evals.totals.passed}
            <span className="text-xl text-ink-500"> / {evals.totals.cases}</span>
          </p>
          <p className="mt-1 text-sm text-ink-700">{pct}% passing</p>
        </div>
        <div className="card p-6">
          <p className="label">Planted errors caught</p>
          <p className="num mt-2 text-4xl font-semibold">
            {evals.adversarial.caught}
            <span className="text-xl text-ink-500"> / {evals.adversarial.mutations}</span>
          </p>
          <p className="mt-1 text-sm text-ink-700">Numeric mutations in the summary and sections</p>
        </div>
        <div className="card p-6">
          <p className="label">False alarms on rounding</p>
          <p className="num mt-2 text-4xl font-semibold">
            {evals.adversarial.falseAlarms}
            <span className="text-xl text-ink-500"> / {evals.adversarial.roundingVariants}</span>
          </p>
          <p className="mt-1 text-sm text-ink-700">Honest rounding such as $1.50B written as $1.5B</p>
        </div>
      </div>

      <div className="mt-10 space-y-6">
        {evals.groups.map((g) => (
          <div key={g.name} className="card overflow-x-auto">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink-100 px-6 py-4">
              <div>
                <h2 className="font-semibold">{g.name}</h2>
                <p className="mt-0.5 text-sm text-ink-700">{g.description}</p>
              </div>
              <span
                className={`num rounded-full px-2.5 py-0.5 text-sm font-medium ${g.passed === g.cases ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}
              >
                {g.passed} / {g.cases}
              </span>
            </div>
            <table className="num w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-500">
                  <th className="px-6 py-2 font-medium">Case</th>
                  <th className="px-3 py-2 font-medium">Expected</th>
                  <th className="px-3 py-2 font-medium">Got</th>
                  <th className="px-6 py-2 text-right font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {evals.cases
                  .filter((c) => c.group === g.name)
                  .map((c) => (
                    <tr key={c.name} className="border-t border-ink-100">
                      <td className="px-6 py-2">{c.name}</td>
                      <td className="px-3 py-2 font-mono text-xs text-ink-700">{c.expected}</td>
                      <td className="px-3 py-2 font-mono text-xs text-ink-700">{c.actual}</td>
                      <td
                        className={`px-6 py-2 text-right font-medium ${c.pass ? "text-emerald-600" : "text-red-600"}`}
                      >
                        {c.pass ? "Pass" : "Fail"}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>

      <LiveChecks />

      <p className="mt-8 text-xs text-ink-500">
        Offline results generated {new Date(evals.generatedAt).toUTCString()} by{" "}
        <code className="font-mono">npm run eval:update</code>. The same cases run in{" "}
        <code className="font-mono">npm test</code>.
      </p>
    </div>
  );
}
