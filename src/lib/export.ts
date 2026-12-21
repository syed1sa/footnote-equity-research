import { modelBasis, modelNames, EQUITY_RATES } from "./finance/equity";
import { scenarioValue, dcfPerShare } from "./finance/valuation";
import { formatFactValue } from "./facts";
import type { ResearchReport } from "./types";

export function provenance(r: ResearchReport) {
  return (
    (r.imported ? "Imported · originals unconfirmed · " : "") +
    (r.origin === "demo"
      ? "Fictional demo · sample data"
      : r.origin === "live"
        ? "SEC data snapshot"
        : "Unknown origin")
  );
}
export function scenarioSummary(r: ResearchReport) {
  const v = r.valuation,
    a = r.scenario;
  const eq = r.equityModel;
  if (eq) {
    const label = modelNames[eq.kind] + " · FY" + eq.fy + " · " + modelBasis[eq.kind];
    if (eq.kind === "earnings") {
      const multiple = r.earningsMultiple ?? Math.max(0.1, Math.min(10000, eq.price / eq.base));
      return (
        label +
        " Multiple " +
        multiple.toFixed(3) +
        "× · " +
        (eq.base * multiple).toFixed(2) +
        " USD per share."
      );
    }
    if (eq.kind === "book")
      return (
        label +
        " Multiple " +
        (r.bookMultiple ?? 1).toFixed(3) +
        "× · " +
        (eq.base * (r.bookMultiple ?? 1)).toFixed(2) +
        " USD per share."
      );
    const scenario = a ?? { ...EQUITY_RATES, growth: eq.impliedGrowth ?? 0 };
    return (
      label +
      " " +
      scenario.years +
      " years · growth " +
      (100 * scenario.growth).toFixed(2) +
      "% · cost of equity " +
      (scenario.discountRate * 100).toFixed(2) +
      "% · terminal " +
      (scenario.terminalGrowth * 100).toFixed(2) +
      "% · " +
      (scenarioValue(eq, scenario)?.toFixed(2) ?? "unavailable") +
      " USD per share."
    );
  }
  if (!v || !a) return "";
  const value = dcfPerShare(v.fcf, v.netCash, v.shares, a);
  return `Scenario · ${value === undefined ? "unavailable" : value.toFixed(2) + " USD per share"} · firm cash flow ${v.fcf} USD · net cash ${v.netCash} USD · ${v.shares} shares · growth ${a.growth * 100}% · WACC ${a.discountRate * 100}% · terminal ${a.terminalGrowth * 100}% · ${a.years} years.${v.balanceDate ? " Balance " + v.balanceDate : ""}`;
}
const CITE = /\[((?:[FNS]\d+)(?:\s*,\s*[FNS]\d+)*)\]/g;

/** The note as Markdown, with citations turned into numbered footnotes and a source list. */
export function toMarkdown(r: ResearchReport): string {
  const facts = new Map(r.facts.map((f) => [f.id, f]));
  const news = new Map(r.news.map((n) => [n.id, n]));
  const filings = new Map(r.filings.map((f) => [f.id, f]));
  const order: string[] = [];
  const num = (id: string) => {
    if (!order.includes(id)) order.push(id);
    return order.indexOf(id) + 1;
  };
  const cite = (text: string) =>
    text.replace(CITE, (_, ids: string) =>
      ids
        .split(",")
        .map((s) => `[^${num(s.trim())}]`)
        .join(""),
    );

  const lines: string[] = [
    `# ${r.note.headline}`,
    "",
    `**${r.profile.name} (${r.profile.ticker})** · ${r.profile.exchange ?? ""} · CIK ${r.profile.cik}  `,
    `Generated ${r.generatedAt.slice(0, 16).replace("T", " ")} UTC · ${provenance(r)} · ${r.generatorVersion ?? "Legacy generator"}`,
    r.withheld
      ? "Narrative withheld."
      : `${r.check.numbersVerified} of ${r.check.numbersFound} claims matched the ledger. External accuracy unassessed.`,
    ...r.warnings.map((w) => "> " + w),
    scenarioSummary(r),
    "",
    `> ${cite(r.note.summary)}`,
    "",
  ];
  for (const s of r.note.sections) {
    lines.push(`## ${s.title}`, "");
    for (const p of s.paragraphs) lines.push(cite(p.text), "");
  }
  lines.push("---", "", "### Sources", "");
  if (r.referenceOnly) for (const f of r.facts) num(f.id);
  if (r.equityModel) for (const id of Object.values(r.equityModel.factIds)) num(id);
  if (r.valuation) for (const id of Object.values(r.valuation.factIds)) if (id) num(id);
  for (const id of order) for (const child of facts.get(id)?.source.inputs ?? []) num(child);
  order.forEach((id, i) => {
    const f = facts.get(id);
    const n = news.get(id);
    const fl = filings.get(id);
    let line = "";
    if (f) {
      const src = f.source;
      line = `${id} · ${f.key} · ${f.label}${f.period ? `, ${f.period}` : ""}: ${formatFactValue(f)}. ${
        src.kind === "computed"
          ? `Computed: ${src.formula} (from ${src.inputs?.map((i) => i + " [^" + num(i) + "]").join(", ")}).`
          : `${src.provider}, ${src.title}${src.concept ? `, ${src.concept}` : ""}${src.url ? `. ${src.url}` : ""}`
      }`;
    } else if (n) line = `${n.publisher}, "${n.title}", ${n.published.slice(0, 10)}. ${n.url}`;
    else if (fl) line = `SEC ${fl.form} filed ${fl.filed}. ${fl.url}`;
    else line = id;
    if (f?.source.series)
      line += " Daily closes " + f.source.series.map((p) => p.date + "=" + p.close).join(", ");
    if (f?.source.end) line += " Period " + (f.source.start ? f.source.start + " to " : "") + f.source.end;
    lines.push(`[^${i + 1}]: ${line}`);
  });
  lines.push("", "_Generated automatically for information and education. Not investment advice._");
  return lines.join("\n");
}

/** The full fact ledger as CSV, for spreadsheets and notebooks. */
export function toCsv(r: ResearchReport): string {
  const esc = (v: unknown) => {
    if (typeof v === "string" && /^\s*[=+@-]/.test(v)) v = "'" + v;
    const t = v === undefined || v === null ? "" : String(v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const head = [
    "id",
    "key",
    "label",
    "period",
    "value",
    "unit",
    "source_kind",
    "provider",
    "form",
    "accession",
    "filed",
    "concept",
    "formula",
    "inputs",
    "url",
    "start",
    "end",
    "origin",
    "warnings",
    "series",
    "scenario",
    "generator",
    "selection",
  ];
  const rows = r.facts.map((f) =>
    [
      f.id,
      f.key,
      f.label,
      f.period,
      f.value,
      f.unit,
      f.source.kind,
      f.source.provider,
      f.source.form,
      f.source.accession,
      f.source.filed,
      f.source.concept,
      f.source.formula,
      f.source.inputs?.join(" "),
      f.source.url,
      f.source.start,
      f.source.end,
      provenance(r),
      r.warnings.join(" | "),
      f.source.series?.map((p) => p.date + "=" + p.close).join(" "),
      scenarioSummary(r),
      r.generatorVersion,
      f.source.selection,
    ]
      .map(esc)
      .join(","),
  );
  return [head.join(","), ...rows].join("\n") + "\n";
}

export function download(name: string, body: string, type: string) {
  const blob = new Blob([body], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
