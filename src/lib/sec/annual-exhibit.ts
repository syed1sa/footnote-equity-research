import { type CompanyFactsFile, type XbrlPoint, filingDocUrl } from "./edgar";
import type { CompanyProfile } from "../types";
import { readInline, reported, type loadInline } from "./inline";
import { CONCEPTS, INSTANT_ITEMS, type LineItem } from "./xbrl";

// Clorox filed its FY2026 statements in a second inline document. The
// accession and filename are pinned, never taken from an outbound link.
export async function annualExhibit(p: CompanyProfile, f: CompanyFactsFile, load?: typeof loadInline) {
  if (load && +p.cik === +f.cik) {
    const annual = p.filings.find((x) => x.form === "10-K");
    if (
      annual &&
      ((+p.cik === 202058 && annual.accession === "0000202058-26-000015") ||
        (+p.cik === 1841666 && annual.accession === "0001841666-26-000015"))
    ) {
      const end = annual.reportDate!;
      const lh = +p.cik === 202058;
      const tag = lh ? "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax" : "apa:RevenuesAndOther";
      const [ns, name] = tag.split(":");
      const current = f.facts[ns]?.[name]?.units.USD ?? [];
      const rows = readInline(await load(p, annual), p.cik, new Set([tag]));
      let total = reported(rows, tag, end, "USD", true);
      let selection = "Annual revenues and other income, as labelled on the face of the statement.";
      if (lh) {
        // The 2025 10-K tags its total with a quarterly context. Accept
        // the annual period only when both same-period lines sum exactly
        // to that disclosed total. Otherwise exclude it entirely.
        const product = reported(rows, tag, end, "USD", true, "us-gaap:ProductMember");
        const service = reported(rows, tag, end, "USD", true, "us-gaap:ServiceMember");
        if (
          !product ||
          !service ||
          product.start !== service.start ||
          product.start !== "2025-01-04" ||
          end !== "2026-01-02"
        )
          return f;
        const value = product.value + service.value;
        if (
          !current.some(
            (x) =>
              x.accn === annual.accession && x.end === end && x.val === value && x.start === "2025-10-04",
          )
        )
          return f;
        selection =
          "The 10-K total has a quarterly context. Verified the year using annual product revenue (" +
          product.value +
          " USD) plus services (" +
          service.value +
          " USD) in the same statement.";
        total = { ...product, member: "", value };
      }
      if (
        !total ||
        total.value <= 0 ||
        current.some((x) => x.accn === annual.accession && x.end === end && x.start === total.start)
      )
        return f;
      const point: XbrlPoint = {
        start: total.start,
        end,
        accn: annual.accession,
        filed: annual.filed,
        form: "10-K",
        fp: "FY",
        fy: 2025,
        val: total.value,
        selection,
      };
      const existing = f.facts[ns]?.[name];
      return {
        ...f,
        facts: {
          ...f.facts,
          [ns]: {
            ...f.facts[ns],
            [name]: { ...existing, units: { ...existing?.units, USD: [...current, point] } },
          },
        },
      };
    }
  }
  const accession = "0000021076-26-000034";
  const filing = p.filings.find(
    (x) => x.accession === accession && x.form === "10-K" && x.reportDate === "2026-06-30",
  );
  if (
    !load ||
    p.ticker !== "CLX" ||
    +p.cik !== 21076 ||
    +f.cik !== 21076 ||
    !filing ||
    f.facts["us-gaap"]?.Assets?.units.USD?.some((pt) => pt.accn === accession)
  )
    return f;
  const end = "2026-06-30",
    url = filingDocUrl(p.cik, accession, "clx-20260630_d2.htm");
  const primary = await load(p, filing);
  if (!primary.includes('href="clx-20260630_d2.htm"')) return f;
  // The context and unit declarations live in the primary document.
  const html = primary + (await load(p, { ...filing, url }));
  const data = readInline(html, p.cik, new Set(Object.values(CONCEPTS).flat()));
  const amounts: CompanyFactsFile["facts"]["us-gaap"] = {};
  for (const [item, names] of Object.entries(CONCEPTS)) {
    const unit = ["epsDiluted", "dividendPerShare"].includes(item)
      ? "USD/shares"
      : item === "dilutedShares"
        ? "shares"
        : "USD";
    for (const concept of names) {
      if (!concept.startsWith("us-gaap:")) continue;
      const flow = !INSTANT_ITEMS.has(item as LineItem),
        x = reported(data, concept, end, unit, flow);
      if (!x || (flow && x.start !== "2025-07-01")) continue;
      const point: XbrlPoint = {
        start: x.start,
        end,
        form: "10-K",
        filed: filing.filed,
        fy: 2026,
        fp: "FY",
        val: x.value,
        accn: accession,
      };
      amounts[concept.split(":")[1]] = { units: { [unit]: [point] } };
    }
  }
  const total = amounts.Assets?.units.USD[0].val;
  if (
    !total ||
    total !== amounts.LiabilitiesAndStockholdersEquity?.units.USD[0].val ||
    !amounts.RevenueFromContractWithCustomerExcludingAssessedTax ||
    !amounts.NetIncomeLoss
  )
    return f;
  const tags = { ...f.facts["us-gaap"] };
  for (const [concept, amount] of Object.entries(amounts)) {
    const previous = tags[concept],
      units = { ...previous?.units };
    for (const [unit, points] of Object.entries(amount.units)) {
      const old = units[unit] ?? [];
      if (!old.some((x) => x.accn === accession)) units[unit] = [...old, ...points];
    }
    tags[concept] = { ...previous, units };
  }
  return { ...f, facts: { ...f.facts, "us-gaap": tags } };
}
