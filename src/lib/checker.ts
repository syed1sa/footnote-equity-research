import { claim, headline, titles } from "./writer/claims";
import type { CheckIssue, CheckReport, Fact, NewsItem, ResearchNote, FilingRef } from "./types";

export interface ParsedNumber {
  raw: string;
  /** Value in base units: dollars, percentage points, multiples or plain numbers. */
  value: number;
  kind: "money" | "percent" | "multiple" | "quantity" | "plain";
  /** Half of the smallest displayed step, in base units. */
  tolerance: number;
}

const SCALE: Record<string, number> = {
  t: 1e12,
  trillion: 1e12,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
  m: 1e6,
  mn: 1e6,
  million: 1e6,
  k: 1e3,
  thousand: 1e3,
};

const CITE_RE = /\[((?:[FNS]\d+)(?:\s*,\s*[FNS]\d+)*)\]/g;

/** Removes text that contains digits but is not a figure: citations, dates, fiscal labels. */
function scrub(text: string): string {
  return text
    .replace(CITE_RE, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/\b(?:FY|CY|H[12]|Q[1-4])\s?'?\d{2,4}\b/gi, " ")
    .replace(/\bQ[1-4]\b/g, " ")
    .replace(/\b(?:19|20)\d{2}s?\b(?![.,]\d)(?!\s*(?:%|x\b|times|trillion|billion|million|thousand|bn|mn))/g, " ")
    .replace(
      /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2}\b/g,
      " ",
    )
    .replace(/\b\d+[- ](?:day|week|month|year|quarter)s?\b/gi, " ");
}

export function extractNumbers(text: string): ParsedNumber[] {
  const out: ParsedNumber[] = [];
  const re =
    /(-|−)?(\$)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(trillion|billion|million|thousand|bn|mn|[TBMK](?![a-z]))?\s*(%\s*points?\b|%|percentage points?\b|pp\b|points?\b|percent\b|x\b|times\b)?/gi;
  for (const m of scrub(text).matchAll(re)) {
    const [raw, neg, dollar, intPart, dec, scaleWord, suffix] = m;
    const decimals = dec ? dec.length : 0;
    const base = Number(intPart.replace(/,/g, "") + (dec ? "." + dec : ""));
    if (!Number.isFinite(base)) continue;
    const scale = scaleWord ? (SCALE[scaleWord.toLowerCase()] ?? 1) : 1;
    const step = Math.pow(10, -decimals);
    let kind: ParsedNumber["kind"];
    const sfx = suffix?.toLowerCase();
    if (sfx && (sfx.startsWith("%") || sfx.startsWith("percent") || sfx === "pp" || sfx.startsWith("point")))
      kind = "percent";
    else if (sfx === "x" || sfx === "times") kind = "multiple";
    else if (dollar) kind = "money";
    else if (scaleWord) kind = "quantity";
    else kind = "plain";
    const value = (neg ? -1 : 1) * base * scale;
    out.push({ raw: raw.trim(), value, kind, tolerance: (step / 2) * scale * 1.0001 + 1e-9 });
  }
  return out;
}

/** The forms a fact's value can take in prose, in the same base units as ParsedNumber. */
function factForms(f: Fact): { kind: ParsedNumber["kind"]; value: number }[] {
  if (typeof f.value !== "number") return [];
  const v = f.value;
  switch (f.unit) {
    case "USD":
      return [
        { kind: "money", value: v },
        { kind: "quantity", value: v },
      ];
    case "USD/share":
      return [
        { kind: "money", value: v },
        { kind: "plain", value: v },
      ];
    case "percent":
      return [{ kind: "percent", value: v * 100 }];
    case "x":
      return [
        { kind: "multiple", value: v },
        { kind: "plain", value: v },
      ];
    case "ratio":
      return [
        { kind: "plain", value: v },
        { kind: "multiple", value: v },
        { kind: "percent", value: v * 100 },
      ];
    case "shares":
    case "count":
      return [
        { kind: "quantity", value: v },
        { kind: "plain", value: v },
      ];
    default:
      return [];
  }
}

export function numberMatchesFact(n: ParsedNumber, f: Fact): boolean {
  return factForms(f).some((form) => form.kind === n.kind && Math.abs(form.value - n.value) <= n.tolerance);
}

const ABBREV = /\b(Inc|Corp|Co|Ltd|Plc|LLC|Bros|Mr|Ms|Dr|St|No|vs|approx|U\.S|N\.V|S\.A|e\.g|i\.e)\./g;

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .replace(ABBREV, (m) => m.replace(/\./g, "\u0000"))
    .split(/(?<=[.!?])\s+(?=[A-Z("“'])/)
    .map((s) => s.replace(/\u0000/g, ".").trim())
    .filter(Boolean);
}

export function citationsIn(sentence: string): string[] {
  const ids: string[] = [];
  for (const m of sentence.matchAll(CITE_RE)) ids.push(...m[1].split(",").map((s) => s.trim()));
  return ids;
}

export interface CheckContext {
  facts: Fact[];
  news: NewsItem[];
  filings: (FilingRef & { id: string })[];
}

export function checkNote(note: ResearchNote, ctx: CheckContext): CheckReport {
  const factById = new Map(ctx.facts.map((f) => [f.id, f]));
  const newsById = new Map(ctx.news.map((n) => [n.id, n]));
  const filingIds = new Set(ctx.filings.map((f) => f.id));
  const issues: CheckIssue[] = [];
  let numbersFound = 0;
  let numbersVerified = 0;
  let citationsFound = 0;
  let citationsValid = 0;
  let unassessed = 0;
  let uncited = 0;

  const blocks: { sectionId: string; text: string }[] = [
    { sectionId: "headline", text: note.headline },
    { sectionId: "summary", text: note.summary },
    ...note.sections.map((s) => ({ sectionId: "title", text: s.title })),
    ...note.sections.flatMap((s) => s.paragraphs.map((p) => ({ sectionId: s.id, text: p.text }))),
  ];

  for (const block of blocks) {
    for (const sentence of splitSentences(block.text)) {
      const cites = citationsIn(sentence);
      // A generated claim must reproduce the exact typed ledger entry, including
      // its issuer, signed value, period, metric and unit. Other prose is diagnostic only.
      const canonical = cites.length === 1 ? factById.get(cites[0]) : undefined;
      const exact = canonical && claim(canonical) === sentence;
      const nums = exact
        ? []
        : extractNumbers(sentence.includes(" · ") ? sentence.split(" was ").at(-1)! : sentence);
      if (exact) {
        numbersFound++;
        numbersVerified++;
      }
      if (!exact && !nums.length && ![headline, ...Object.values(titles)].includes(sentence)) unassessed++;
      if (!exact && sentence.includes(" · ") && !nums.length)
        issues.push({
          severity: "error",
          sectionId: block.sectionId,
          message: "Claim does not match the cited ledger entry.",
          excerpt: sentence,
        });
      if (!cites.length && ![headline, ...Object.values(titles)].includes(sentence)) {
        uncited++;
        if (nums.length) {
          issues.push({
            severity: "error",
            sectionId: block.sectionId,
            message: "A sentence with figures has no citation.",
            excerpt: sentence,
          });
        }
      }
      const citedFacts: Fact[] = [];

      for (const id of cites) {
        citationsFound++;
        const f = factById.get(id);
        const n = newsById.get(id);
        if (f) {
          citationsValid++;
          citedFacts.push(f);
        } else if (n) {
          citationsValid++;
        } else if (filingIds.has(id)) {
          citationsValid++;
        } else {
          issues.push({
            severity: "error",
            sectionId: block.sectionId,
            message: `Citation ${id} does not point to any source.`,
            excerpt: sentence,
          });
        }
      }
      for (const n of nums) {
        numbersFound++;
        const negative = /\b(fell|declined|decreased|down|discount|loss of)\b/i.test(sentence);
        const actual = negative && n.kind === "percent" && n.value > 0 ? { ...n, value: -n.value } : n;
        const matches = citedFacts.some((f, i) => {
          if (citedFacts.length === nums.length && nums[i] !== n) return false;
          if (!numberMatchesFact(actual, f)) return false;
          if (!f.key.includes(".")) return true;
          if (sentence.includes(" · ")) {
            const prefix = claim(f).split(" was ")[0] + " was ";
            return sentence.startsWith(prefix) && sentence.endsWith(` [${f.id}].`) && nums.length === 1;
          }
          if (nums.length !== 1 || citedFacts.length !== 1) return false;
          if (f.key.includes(".peerPremium.")) {
            const metric = f.key.endsWith(".pe") ? "P/E" : "P/S";
            return (
              sentence.startsWith(metric + " ") &&
              (actual.value < 0 ? /\bdiscount\b/i : /\bpremium\b/i).test(sentence)
            );
          }
          const year = sentence.match(/FY\s?(\d{4})/i);
          if (year && !f.period?.includes(year[1])) return false;
          const ticker = f.key.split(".")[0].replace(/^peer:/, "");
          const subject = sentence
            .replace(new RegExp("^" + ticker.replace(/[^a-zA-Z0-9-]/g, "") + "\\s+", "i"), "")
            .replace(/^the /i, "");
          const metric = f.key.includes(".operatingMarginChange.")
            ? "operating margin"
            : f.key.includes(".revenueGrowth.")
              ? "revenue"
              : f.label.toLowerCase();
          return (
            subject.toLowerCase().startsWith(metric + " ") &&
            (!/\bper share\b/i.test(sentence) || f.unit === "USD/share")
          );
        });
        if (matches) {
          numbersVerified++;
          continue;
        }
        if (!cites.length) continue; // Already reported as uncited.
        const elsewhere = ctx.facts.filter((f) => numberMatchesFact(n, f)).slice(0, 3);
        issues.push(
          elsewhere.length
            ? {
                severity: "warning",
                sectionId: block.sectionId,
                message: `${n.raw} is not in the cited source but matches ${elsewhere.map((f) => `${f.id} (${f.label}${f.period ? `, ${f.period}` : ""})`).join(" or ")}.`,
                excerpt: sentence,
              }
            : {
                severity: "error",
                sectionId: block.sectionId,
                message: `${n.raw} does not match any cited source.`,
                excerpt: sentence,
              },
        );
      }
    }
  }

  return {
    numbersFound,
    numbersVerified,
    citationsFound,
    citationsValid,
    uncitedSentences: uncited,
    issues,
    unassessed,
    status: issues.length ? "review" : unassessed || !numbersFound ? "unassessed" : "consistent",
  };
}
