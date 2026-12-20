import type { CompanyFactsFile, XbrlPoint } from "./edgar";
import { filingIndexUrl } from "./edgar";
import type { FactStore } from "../facts";
import type { Financials } from "../finance/statements";
import type { Support } from "./supplement";
import { reported } from "./inline";

// These balance sheets present one current debt line, or combine debt and
// lease obligations. Verify a complete current liability subtotal before
// using that presentation. Never interpret an omitted field as zero.
const layout: Record<number, { debt: string[]; other: string[]; leases?: boolean }> = {
  789019: {
    debt: ["LongTermDebtCurrent"],
    other: [
      "AccountsPayableCurrent",
      "EmployeeRelatedLiabilitiesCurrent",
      "AccruedIncomeTaxesCurrent",
      "ContractWithCustomerLiabilityCurrent",
      "OtherLiabilitiesCurrent",
    ],
  },
  909832: {
    debt: ["LongTermDebtCurrent"],
    other: [
      "AccountsPayableCurrent",
      "AccruedLiabilitiesCurrent",
      "DeferredRevenueCurrent",
      "DividendsPayableCurrent",
      "EmployeeRelatedLiabilitiesCurrent",
      "OtherLiabilitiesCurrent",
    ],
  },
  27419: {
    debt: ["LongTermDebtAndCapitalLeaseObligationsCurrent"],
    other: ["AccountsPayableCurrent", "AccruedLiabilitiesCurrent"],
    leases: true,
  },
  21344: {
    debt: ["LongTermDebtAndCapitalLeaseObligationsCurrent", "NotesAndLoansPayable"],
    other: [
      "AccountsPayableAndAccruedLiabilitiesCurrent",
      "AccruedIncomeTaxesCurrent",
      "LiabilitiesOfDisposalGroupIncludingDiscontinuedOperation",
    ],
    leases: true,
  },
  200406: {
    debt: ["ShortTermBorrowings"],
    other: [
      "AccountsPayableCurrent",
      "AccruedLiabilitiesCurrent",
      "jnj:AccruedRebatesReturnsAndPromotions",
      "EmployeeRelatedLiabilitiesCurrent",
      "AccruedIncomeTaxesCurrent",
    ],
  },
};
export function resolveDebt(
  file: CompanyFactsFile,
  fin: Financials,
  store: FactStore,
  ticker: string,
  doc?: Support,
) {
  const b = fin.latestBalance;
  if (!b || (b.currentDebt && b.shortBorrowings)) return;
  const spec = layout[+file.cik],
    tags = file.facts["us-gaap"];
  if (!spec || !tags) return;
  const match = (tag: string) => {
    const points =
      tags[tag]?.units.USD?.filter((p) => p.end === b.end && !p.start && /^10-[KQ](\/A)?$/.test(p.form)) ??
      [];
    return points.sort((x, y) => y.filed.localeCompare(x.filed));
  };
  const total = match("LiabilitiesCurrent")[0];
  if (!total || total.val <= 0) return;
  const read = (tag: string): XbrlPoint | undefined => {
    if (tag.startsWith("jnj:") && doc?.filing.accession === total.accn) {
      const n = reported(doc.rows, tag, b.end, "USD", false);
      return n && n.value >= 0 ? { ...total, val: n.value } : undefined;
    }
    const candidates = match(tag).filter((p) => p.accn === total.accn);
    if (
      candidates.length &&
      candidates.every((p) => Number.isFinite(p.val) && p.val >= 0 && p.val === candidates[0].val)
    )
      return candidates[0];
  };
  const parts = [...spec.debt, ...spec.other];
  const rows = parts.map(read);
  if (rows.some((p) => !p) || rows.reduce((sum, p) => sum + p!.val, 0) !== total.val) return;
  const current = rows.slice(0, spec.debt.length).reduce((s, p) => s + p!.val, 0);
  for (const tag of [
    "DebtCurrent",
    "CommercialPaper",
    "ShortTermBorrowings",
    "NotesAndLoansPayable",
    "LongTermDebtCurrent",
  ]) {
    const p = read(tag);
    if (p && p.val > 0 && !spec.debt.includes(tag) && !(tag === "DebtCurrent" && p.val === current)) return;
  }
  const cashTag =
    +file.cik === 27419
      ? "CashCashEquivalentsAndShortTermInvestments"
      : "CashAndCashEquivalentsAtCarryingValue";
  const longTag = spec.leases ? "LongTermDebtAndCapitalLeaseObligations" : "LongTermDebtNoncurrent";
  const cash = read(cashTag),
    long = read(longTag);
  if (
    !cash ||
    !long ||
    (b.cash && b.cash.value !== cash.val) ||
    (b.longTermDebt && b.longTermDebt.value !== long.val)
  )
    return;
  if (
    +file.cik === 27419 &&
    cash.val !== read("CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents")?.val
  )
    return;
  const period = "As of " + b.end;
  const fact = (tag: string, p: XbrlPoint) =>
    store.add(
      ticker + ".presented." + tag,
      tag.replace(/([a-z])([A-Z])/g, "$1 $2"),
      p.val,
      "USD",
      {
        kind: "sec-xbrl",
        provider: "SEC EDGAR",
        form: p.form,
        title: p.form + " balance sheet",
        accession: p.accn,
        filed: p.filed,
        end: p.end,
        concept: tag.includes(":") ? tag : "us-gaap:" + tag,
        url: filingIndexUrl(String(file.cik), p.accn),
      },
      period,
    );
  const inputs = parts.map((tag, i) => fact(tag, rows[i]!));
  b.presentedCurrent = store.addComputed(
    ticker + ".presented.current",
    "Separately presented current borrowings",
    current,
    "USD",
    "Sum of " +
      spec.debt.join(" and ") +
      ". Cross-check all listed components against total current liabilities.",
    [...inputs, fact("LiabilitiesCurrent", total)],
    period,
  );
  b.cash ??= fact(cashTag, cash);
  b.longTermDebt ??= fact(longTag, long);
  fin.warnings.push(
    "Debt includes separately presented borrowings. The current liability rows reconcile to the filed total. Financing inside other balances may be excluded." +
      (spec.leases ? " The debt lines include lease obligations." : ""),
  );
}
