import type { CompanyFactsFile, XbrlPoint } from "./edgar";
import { filingDocUrl, filingIndexUrl } from "./edgar";
import { interimEnd, annualSeries, CONCEPTS } from "./xbrl";
import { commonTitle, listsCommon, readInline, reported, type InlineNumber, type loadInline } from "./inline";
import type { FactStore } from "../facts";
import type { Financials } from "../finance/statements";
import type { CompanyProfile, FilingRef, PeerRow } from "../types";

// ExxonMobil's July 2026 holding-company reorganisation was one for one.
// Only link filings preceding the succession, retaining their original CIK.
// https://www.sec.gov/Archives/edgar/data/34088/000119312526291986/d70995d8k.htm
export async function withPredecessor(
  ticker: string,
  file: CompanyFactsFile,
  load: (cik: string) => Promise<CompanyFactsFile>,
) {
  // The merger changed the reporting perimeter. Preserve source CIKs and
  // do not project the predecessor's share count onto the combined entity.
  // https://www.sec.gov/Archives/edgar/data/2134688/000110465926137625/tm2631345d27_8k12b.htm
  if (
    ticker === "SYY" &&
    +file.cik === 2134688 &&
    /^sysco holdings/i.test(file.entityName) &&
    !interimEnd(file) &&
    !annualSeries(file, "totalAssets", String(file.cik)).size
  ) {
    const old = await load("0000096021").catch(() => undefined);
    if (!old || +old.cik !== 96021 || !/^sysco/i.test(old.entityName)) return file;
    const mapped: CompanyFactsFile["facts"]["us-gaap"] = {};
    const names = new Set(
      Object.values(CONCEPTS)
        .flat()
        .map((k) => k.split(":")[1]),
    );
    for (const [tag, part] of Object.entries(old.facts["us-gaap"] ?? {})) {
      if (!names.has(tag)) continue;
      const units = Object.fromEntries(
        Object.entries(part.units).map(([unit, pts]) => [
          unit,
          pts
            .filter((p) => p.filed < "2026-12-15" && p.end >= "2019-01-01" && p.end < "2026-12-15")
            .map((p) => ({ ...p, sourceCik: "0000096021" })),
        ]),
      );
      mapped[tag] = { ...part, units };
    }
    return { ...file, facts: { "us-gaap": mapped } };
  }
  if (ticker !== "XOM" || +file.cik !== 2115436 || !interimEnd(file)) return file;
  const old = await load("0000034088").catch(() => undefined);
  if (!old || +old.cik !== 34088 || !/^exxon mobil/i.test(old.entityName) || !/^exxon/i.test(file.entityName))
    return file;
  const tags = { ...file.facts["us-gaap"] };
  const selected = new Set([
    ...Object.values(CONCEPTS)
      .flat()
      .map((k) => k.split(":")[1]),
    "LongTermDebtAndCapitalLeaseObligations",
    "TemporaryEquityCarryingAmount",
    "RedeemableNoncontrollingInterestEquityCarryingAmount",
    "CostsAndExpenses",
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
    "WeightedAverageNumberOfSharesOutstandingBasic",
    "EarningsPerShareBasic",
  ]);
  for (const [name, item] of Object.entries(old.facts["us-gaap"] ?? {})) {
    if (!selected.has(name)) continue;
    const units = { ...tags[name]?.units };
    for (const [unit, points] of Object.entries(item.units)) {
      const prior = points
        .filter(
          (p) =>
            p.end >= "2019-01-01" &&
            p.end < "2026-07-01" &&
            p.filed < "2026-07-01" &&
            /^10-[KQ](\/A)?$/.test(p.form),
        )
        .map((p) => ({ ...p, sourceCik: "0000034088" }));
      if (prior.length) units[unit] = [...prior, ...(units[unit] ?? [])];
    }
    tags[name] = { ...item, units };
  }
  const merged = { ...file, facts: { ...file.facts, "us-gaap": tags } };
  return annualSeries(merged, "revenue", String(file.cik)).has(2025) ? merged : file;
}

const cover = "dei:EntityCommonStockSharesOutstanding";
const interest = "ifrs-full:InterestPaidClassifiedAsFinancingActivities";
const noncurrent = [
  "NoncurrentPortionOfNoncurrentBondsIssued",
  "LongtermBorrowings",
  "NoncurrentWarrantLiability",
  "DeferredTaxLiabilities",
  "NoncurrentLeaseLiabilities",
  "NoncurrentRecognisedLiabilitiesDefinedBenefitPlan",
  "OtherNoncurrentLiabilities",
  "NoncurrentLiabilities",
].map((tag) => "ifrs-full:" + tag);
const concepts = new Set([
  ...noncurrent,
  cover,
  interest,
  "jnj:AccruedRebatesReturnsAndPromotions",
  ...Object.values(CONCEPTS)
    .flat()
    .filter((c) => c.startsWith("ifrs-full:")),
]);
export type Support = { filing: FilingRef; rows: InlineNumber[]; common?: boolean };
export async function supplement(profile: CompanyProfile, load?: typeof loadInline) {
  if (
    !load ||
    ((profile.tickers?.length ?? 0) < 2 &&
      ![1652044, 1326801, 1067983, 1046179, 313838, 1033767, 200406].includes(+profile.cik))
  )
    return;
  const filing = profile.filings.find((f) => ["10-Q", "10-K", "20-F"].includes(f.form));
  if (!filing?.reportDate) return;
  let html = await load(profile, filing);
  // Citigroup reports its registered classes on the second cover document.
  if (
    +profile.cik === 831001 &&
    filing.accession === "0000831001-26-000056" &&
    html.includes('href="c-20260930_d2.htm"')
  )
    html += await load(profile, {
      ...filing,
      url: filingDocUrl(profile.cik, filing.accession, "c-20260930_d2.htm"),
    });
  if (
    +profile.cik === 1046179 &&
    !/each ADS represents (?:five(?: \(5\))?|5) common shares\b/i.test(
      html.replace(/<[^>]+>/g, " ").replace(/(&#160;|&nbsp;|\s)+/g, " "),
    )
  )
    return;
  return {
    filing,
    rows: readInline(html, profile.cik, concepts),
    common: listsCommon(html, profile.cik, profile.ticker),
  };
}
export function issuerDollars(data: Support | undefined, file: CompanyFactsFile) {
  if (!data || +file.cik !== 1046179 || data.filing.form !== "20-F") return;
  const { filing, rows } = data,
    end = filing.reportDate!;
  const facts: CompanyFactsFile["facts"] = { "ifrs-full": {} };
  for (const concept of concepts) {
    if (!concept.startsWith("ifrs-full:")) continue;
    const row = reported(rows, concept, end, "USD", true) ?? reported(rows, concept, end, "USD", false);
    if (!row) continue;
    const p: XbrlPoint = {
      start: row.start,
      end,
      form: filing.form,
      filed: filing.filed,
      accn: filing.accession,
      fy: Number(end.slice(0, 4)),
      fp: "FY",
      val: row.value,
    };
    facts["ifrs-full"][concept.split(":")[1]] = { units: { USD: [p] } };
  }
  const tags = facts["ifrs-full"];
  if (
    !tags.RevenueFromContractsWithCustomers ||
    !tags.ProfitLossAttributableToOwnersOfParent ||
    !tags.Assets ||
    !tags.EquityAndLiabilities ||
    tags.Assets.units.USD[0].val !== tags.EquityAndLiabilities.units.USD[0].val
  )
    return;
  // Exclude the consolidated profit and equity aliases. Parent figures
  // and total equity including minority interests have separate meanings.
  delete tags.ProfitLoss;
  delete tags.Equity;
  return { ...file, facts };
}
function source(d: Support, r: InlineNumber) {
  return {
    kind: "sec-xbrl" as const,
    provider: "SEC EDGAR · inline XBRL",
    url: d.filing.url,
    accession: d.filing.accession,
    form: d.filing.form,
    filed: d.filing.filed,
    start: r.start,
    end: r.end,
    concept: r.concept,
    title: r.member || r.concept,
  };
}
export function translatedBorrowings(d: Support, store: FactStore, key: string, end: string, period: string) {
  if (d.filing.form !== "20-F" || d.filing.reportDate !== end) return;
  const rows = noncurrent.map((tag) => reported(d.rows, tag, end, "USD", false));
  if (rows.some((r) => !r || r.value < 0)) return;
  const total = rows.at(-1)!.value;
  // Only use the bond and loan amounts if the entire reported
  // noncurrent subtotal ties. The lease line is a separate obligation.
  if (total <= 0 || rows.slice(0, -1).reduce((sum, r) => sum + r!.value, 0) !== total) return;
  const inputs = rows.map((r) =>
    store.add(key + ".component." + r!.concept, r!.concept, r!.value, "USD", source(d, r!), period),
  );
  return store.addComputed(
    key,
    "Noncurrent bonds and loans",
    rows[0]!.value + rows[1]!.value,
    "USD",
    "Noncurrent bonds + long-term borrowings. Other rows check the noncurrent liabilities subtotal. Leases excluded.",
    inputs,
    period,
    { end },
  );
}

export function attachSecurity(
  profile: CompanyProfile,
  file: CompanyFactsFile,
  fin: Financials,
  store: FactStore,
  d?: Support,
  kp = "",
) {
  const t = profile.ticker,
    cik = +profile.cik;
  const prefix = kp + t + ".";
  const fy = fin.annual.at(-1);
  if (!fy) return;
  fin.preferPayout = /^(60|6798|49)/.test(profile.sic ?? "");
  if (d?.common && /^10-[QK]$/.test(d.filing.form)) fin.commonListing = true;
  const pref = file.facts["us-gaap"] ?? {};
  fin.bookEligible =
    !!fy.equity &&
    fy.equity > 0 &&
    (profile.tickers?.length ?? 0) === 1 &&
    !Object.entries(pref).some(
      ([tag, v]) =>
        /^(?:PreferredStockValue|PreferredStockSharesOutstanding|RedeemablePreferredStockCarryingAmount|TemporaryEquityCarryingAmount)/.test(
          tag,
        ) && Object.values(v.units).some((a) => a.some((p) => p.end === fy.periodEnd && p.val > 0)),
    );
  // Insurers with a single common listing and explicitly zero preferred
  // shares can use parent book value without modelling industrial cash flow.
  if (
    /^63/.test(profile.sic ?? "") &&
    fin.bookEligible &&
    pref.PreferredStockSharesOutstanding?.units.shares?.some(
      (p) => p.form === "10-K" && p.end === fy.periodEnd && p.val === 0,
    )
  )
    fin.security = "insurance";
  if (!kp && !fin.staleAnnual && !fin.referenceOnly && file.facts["us-gaap"]) {
    const dividend = annualSeries(file, "dividendPerShare", profile.cik).get(fy.fy);
    if (
      dividend &&
      dividend.end === fy.periodEnd &&
      dividend.start === fy.periodStart &&
      dividend.value > 0
    ) {
      fin.dividend = store.add(
        prefix + "dividend.FY" + fy.fy,
        "Common dividends declared per share",
        dividend.value,
        "USD/share",
        {
          kind: "sec-xbrl",
          provider: "SEC EDGAR",
          title: dividend.concept,
          concept: dividend.concept,
          form: dividend.form,
          accession: dividend.accession,
          filed: dividend.filed,
          url: dividend.url,
          start: dividend.start,
          end: dividend.end,
        },
        "FY" + fy.fy,
      );
      if (cik === 19617 && t === "JPM" && /^60/.test(profile.sic ?? "")) fin.security = "bank";
    }
    if (fin.security === "bank") return;
  }
  if (!d) return;
  if (cik === 1046179 && t === "TSM" && d.filing.form === "20-F" && d.filing.reportDate === fy.periodEnd) {
    const row = reported(d.rows, cover, fy.periodEnd, "shares", false);
    if (!row || row.value <= 0) return;
    const ordinary = store.add(
      prefix + "ordinaryShares",
      "TSMC ordinary shares",
      row.value,
      "shares",
      source(d, row),
      row.end,
    );
    const ratio = store.add(
      prefix + "adsRatio",
      "Ordinary shares per ADS",
      5,
      "ratio",
      {
        ...source(d, row),
        kind: "sec-filing",
        concept: undefined,
        title: "20-F cover · each ADS represents five common shares",
      },
      row.end,
    );
    fin.sharesOutstanding = store.addComputed(
      prefix + "adsEquivalent",
      "ADS equivalents at fiscal year end",
      row.value / 5,
      "shares",
      "Ordinary shares / 5 per ADS",
      [ordinary, ratio],
      row.end,
    );
    const paid = reported(d.rows, interest, fy.periodEnd, "USD", true);
    if (paid && paid.value >= 0 && paid.start === fy.periodStart)
      fin.financingInterest = store.add(
        prefix + "financingInterest",
        "Interest paid in financing activities",
        paid.value,
        "USD",
        source(d, paid),
        "FY" + fy.fy,
      );
    fin.security = "ads";
    fin.warnings.push(
      "TSMC’s 20-F convenience translation in USD is used for one year only. Shares are fiscal year-end ADS equivalents. Currency changes and subsequent share changes are excluded.",
    );
    return;
  }
  const alphabet = cik === 1652044 && ["GOOGL", "GOOG"].includes(t);
  const berkshire = cik === 1067983 && ["BRK-B", "BRK-A"].includes(t);
  if (!alphabet && !berkshire && !(cik === 1326801 && t === "META")) return;
  const members = ["us-gaap:CommonClassAMember", "us-gaap:CommonClassBMember"];
  if (alphabet) members.push("goog:CapitalClassCMember");
  const dates = new Set(d.rows.filter((r) => r.concept === cover).map((r) => r.end));
  if (dates.size !== 1) return;
  const end = [...dates][0];
  if (end > d.filing.filed || end < d.filing.reportDate!) return;
  const parts = members.map((m) => reported(d.rows, cover, end, "shares", false, m));
  if (
    parts.some((r) => !r || r.value <= 0) ||
    d.rows.some((r) => r.concept === cover && !members.includes(r.member))
  )
    return;
  const facts = parts.map((row, i) =>
    store.add(
      prefix + "cover." + i,
      "Class " + ["A", "B", "C"][i] + " shares outstanding",
      row!.value,
      "shares",
      source(d, row!),
      end,
    ),
  );
  const scale = berkshire ? 1500 : 1;
  const ratio = store.add(
    prefix + "classRatio",
    "Class B economic units per Class A share",
    scale,
    "ratio",
    {
      ...source(d, parts[0]!),
      kind: "sec-filing",
      concept: undefined,
      title: berkshire
        ? "Shareholder rights · Class B has 1/1,500 of Class A distribution rights"
        : "Equal distribution rights across common share classes",
    },
    end,
  );
  const count =
    (Number(facts[0].value) * scale + Number(facts[1].value) + Number(facts[2]?.value ?? 0)) /
    (t === "BRK-A" ? scale : 1);
  fin.sharesOutstanding = store.addComputed(
    prefix + "equivalentShares",
    "Equivalent common shares for " + t,
    count,
    "shares",
    berkshire
      ? t === "BRK-A"
        ? "A + B / 1,500"
        : "A × 1,500 + B"
      : "Sum of equal economic interests on one cover date",
    [...facts, ratio],
    end,
  );
  fin.security = berkshire ? "insurance" : "equivalent";
  fin.warnings.push(
    "Share-class estimate. All common shares are expressed in " +
      t +
      " economic units and priced at the selected class close. Voting and trading premiums can differ.",
  );
}

// Company Facts omits dimensioned class data. Use a single reported amount
// for the matching class on the 10-K cover. Never combine class EPS figures.
export async function attachClassAmounts(
  profile: CompanyProfile,
  fin: Financials,
  store: FactStore,
  load?: typeof loadInline,
) {
  const fy = fin.annual.at(-1);
  if (
    !load ||
    !fy ||
    fin.staleAnnual ||
    fin.security ||
    fy.epsDiluted !== undefined ||
    !fy.periodStart ||
    !profile.tickers?.includes(profile.ticker) ||
    fin.warnings.some((w) => w.startsWith("Review epsDiluted ending " + fy.periodEnd))
  )
    return;
  const filing = profile.filings.find((f) => f.form === "10-K" && f.reportDate === fy.periodEnd);
  if (!filing) return;
  const html = await load(profile, filing);
  const title = commonTitle(html, profile.cik, profile.ticker);
  if (!title) return;
  const letter = title.match(/\bClass\s+([A-Z])\b/i)?.[1].toUpperCase();
  const member = letter
    ? "us-gaap:CommonClass" + letter + "Member"
    : /^common stock\b/i.test(title)
      ? "us-gaap:CommonStockMember"
      : undefined;
  if (!member) return;
  const eps = "us-gaap:EarningsPerShareDiluted",
    declared = "us-gaap:CommonStockDividendsPerShareDeclared",
    paid = "us-gaap:CommonStockDividendsPerShareCashPaid";
  const rows = readInline(html, profile.cik, new Set([eps, declared, paid]));
  const d = { filing, rows },
    period = "FY" + fy.fy;
  const amount = (tag: string, m = member) => {
    const x = reported(rows, tag, fy.periodEnd, "USD/shares", true, m);
    if (x?.start === fy.periodStart) return x;
  };
  const e = amount(eps);
  if (e) {
    const f = store.add(
      profile.ticker + ".epsDiluted." + period,
      "Diluted EPS · " + title,
      e.value,
      "USD/share",
      source(d, e),
      period,
    );
    fy.epsDiluted = e.value;
    fy.factIds.epsDiluted = f.id;
    fin.commonListing = true;
  }
  if (fin.dividend) return;
  // Ares groups its Class A and non-voting common stock in one disclosure.
  const cls =
    +profile.cik === 1176948 && profile.ticker === "ARES" && letter === "A"
      ? "ares:ClassACommonStockAndNonVotingCommonStockMember"
      : member;
  const dividend = amount(declared, cls) ?? amount(paid, cls);
  if (dividend && dividend.value > 0) {
    fin.dividend = store.add(
      profile.ticker + ".dividend." + period,
      "Common dividends " + (dividend.concept === paid ? "paid" : "declared") + " per share · " + title,
      dividend.value,
      "USD/share",
      source(d, dividend),
      period,
    );
    fin.commonListing = true;
  }
}

export function predecessorFiling(file: CompanyFactsFile): FilingRef | undefined {
  if (+file.cik === 2134688) {
    const old = file.facts["us-gaap"]?.Assets?.units.USD.filter(
      (p) => p.form === "10-K" && p.sourceCik === "0000096021",
    ).sort((a, b) => b.end.localeCompare(a.end))[0];
    if (old)
      return {
        form: old.form,
        reportDate: old.end,
        filed: old.filed,
        accession: old.accn,
        url: filingIndexUrl("96021", old.accn),
        description: "Sysco Corporation · historical statements before the December 2026 merger",
      };
  }
  const point = file.facts["us-gaap"]?.Revenues?.units.USD?.find(
    (p) =>
      p.sourceCik === "0000034088" && p.form === "10-K" && p.end === "2025-12-31" && p.start === "2025-01-01",
  );
  if (point)
    return {
      form: point.form,
      reportDate: point.end,
      filed: point.filed,
      accession: point.accn,
      url: filingIndexUrl("34088", point.accn),
      description: "Exxon Mobil Corporation · predecessor before July 2026",
    };
}

// Dimensionless margins can be compared without converting the native amounts.
export function nativePeer(p: CompanyProfile, d: Support, store: FactStore): PeerRow | undefined {
  const currency =
    +p.cik === 313838 && p.ticker === "SONY"
      ? "JPY"
      : +p.cik === 1033767 && p.ticker === "UMC"
        ? "TWD"
        : undefined;
  if (!currency || d.filing.form !== "20-F") return;
  const end = d.filing.reportDate!;
  const rev = reported(d.rows, "ifrs-full:Revenue", end, currency, true);
  if (!rev || rev.value <= 0) return;
  const key = "peer:" + p.ticker + ".",
    period = "Year ended " + end;
  const native = (r: InlineNumber) =>
    store.add(key + r.concept, r.concept, currency + " " + r.value, "text", source(d, r), period);
  const base = native(rev);
  const row: PeerRow = {
    ticker: p.ticker,
    name: p.name,
    cik: p.cik,
    periodEnd: end,
    fy: Number(end.slice(0, 4)),
    reason: "IFRS margins in " + currency + ". Dollar totals and multiples excluded.",
    factIds: {},
  };
  for (const [field, concept] of [
    ["operatingMargin", "ProfitLossFromOperatingActivities"],
    ["netMargin", "ProfitLossAttributableToOwnersOfParent"],
  ] as const) {
    const n = reported(d.rows, "ifrs-full:" + concept, end, currency, true);
    if (!n || n.start !== rev.start) continue;
    const f = store.addComputed(
      key + field,
      field === "operatingMargin" ? "Operating margin" : "Net margin",
      n.value / rev.value,
      "percent",
      "Reported " + currency + " earnings / reported " + currency + " revenue",
      [native(n), base],
      period,
    )!;
    row[field] = n.value / rev.value;
    row.factIds[field] = f.id;
  }
  if (Object.keys(row.factIds).length) return row;
}
