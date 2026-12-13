import { formatFactValue } from "./facts";
import type { ResearchReport } from "./types";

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
    `Generated ${r.generatedAt.slice(0, 16).replace("T", " ")} UTC · Stance: ${r.note.stance} · Verification score: ${r.check.score}/100 (${r.check.numbersVerified} of ${r.check.numbersFound} figures matched to sources)`,
    "",
    `> ${cite(r.note.summary)}`,
    "",
  ];
  for (const s of r.note.sections) {
    lines.push(`## ${s.title}`, "");
    for (const p of s.paragraphs) lines.push(cite(p.text), "");
  }
  lines.push("---", "", "### Sources", "");
  order.forEach((id, i) => {
    const f = facts.get(id);
    const n = news.get(id);
    const fl = filings.get(id);
    let line = "";
    if (f) {
      const src = f.source;
      line = `${f.label}${f.period ? `, ${f.period}` : ""}: ${formatFactValue(f)}. ${
        src.kind === "computed" ? `Computed: ${src.formula} (from ${src.inputs?.join(", ")}).` : `${src.provider}, ${src.title}${src.concept ? `, ${src.concept}` : ""}${src.url ? `. ${src.url}` : ""}`
      }`;
    } else if (n) line = `${n.publisher}, "${n.title}", ${n.published.slice(0, 10)}. ${n.url}`;
    else if (fl) line = `SEC ${fl.form} filed ${fl.filed}. ${fl.url}`;
    else line = id;
    lines.push(`[^${i + 1}]: ${line}`);
  });
  lines.push("", "_Generated automatically for information and education. Not investment advice._");
  return lines.join("\n");
}

/** The full fact ledger as CSV, for spreadsheets and notebooks. */
export function toCsv(r: ResearchReport): string {
  const esc = (v: unknown) => {
    const t = v === undefined || v === null ? "" : String(v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const head = ["id", "key", "label", "period", "value", "unit", "source_kind", "provider", "form", "accession", "filed", "concept", "formula", "inputs", "url"];
  const rows = r.facts.map((f) =>
    [f.id, f.key, f.label, f.period, f.value, f.unit, f.source.kind, f.source.provider, f.source.form, f.source.accession, f.source.filed, f.source.concept, f.source.formula, f.source.inputs?.join(" "), f.source.url]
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
