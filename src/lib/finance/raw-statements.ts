import { CONCEPTS, daysBetween } from "../sec/xbrl";
import { filingIndexUrl, type CompanyFactsFile } from "../sec/edgar";
import type { FactStore } from "../facts";
import type { Financials } from "./statements";

// Preserve the reported currencies as text so an unsupported amount can
// never flow into a USD calculation, even after an import.
export function referenceOnly(
  file: CompanyFactsFile,
  ticker: string,
  cik: string,
  store: FactStore,
  quarterEnd?: string,
): Financials {
  const units = new Set<string>();
  for (const [metric, concepts] of Object.entries(CONCEPTS)) {
    for (const concept of concepts) {
      const [taxonomy, name] = concept.split(":");
      for (const [unit, rows] of Object.entries(file.facts[taxonomy]?.[name]?.units ?? {})) {
        if (!/^[A-Z]{3}$/.test(unit)) continue;
        const latest = rows
          .filter(
            (p) =>
              Number.isFinite(p.val) &&
              /^(10-K|20-F|40-F|10-Q)(\/A)?$/.test(p.form) &&
              (!p.start || daysBetween(p.start, p.end) >= 80) &&
              (!quarterEnd || (p.end === quarterEnd && (!p.start || daysBetween(p.start, p.end) <= 100))),
          )
          .sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed))[0];
        if (!latest) continue;
        units.add(unit);
        store.add(
          [ticker, "original", metric, concept, unit].join("."),
          name,
          unit + " " + latest.val,
          "text",
          {
            kind: "sec-xbrl",
            provider: "SEC EDGAR",
            title: "Reported amount · no conversion",
            concept,
            accession: latest.accn,
            filed: latest.filed,
            form: latest.form,
            start: latest.start,
            end: latest.end,
            url: filingIndexUrl(cik, latest.accn),
          },
          "Ended " + latest.end,
        );
      }
    }
  }
  return {
    referenceOnly: true,
    interimEnd: quarterEnd,
    warnings: [
      quarterEnd
        ? "Interim statement references for the quarter ended " +
          quarterEnd +
          ". No annual filing under this CIK. Annual comparisons, multiples and valuation are unavailable."
        : "Original statement references only. Current reporting units (" +
          [...units].join(", ") +
          ") do not support a comparable USD report. No currency conversion or valuation was applied.",
    ],
    annual: [],
    quarterRows: [],
    quarters: { revenue: [], netIncome: [] },
    ttm: {},
    ratios: {},
  };
}
