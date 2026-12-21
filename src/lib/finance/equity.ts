import type { FactStore } from "../facts";
import type { Fact, AnnualRow } from "../types";
import type { Financials } from "./statements";
import type { MarketFacts } from "../writer/context";
import { impliedGrowth } from "./valuation";

export type EquityKind = "cash" | "ads" | "dividend" | "book" | "earnings";
export interface EquityModel {
  kind: EquityKind;
  fy: number;
  base: number;
  price: number;
  priceDate: string;
  factIds: { base: string; price: string };
  impliedGrowth?: number;
}
export const EQUITY_RATES = { years: 10, discountRate: 0.1, terminalGrowth: 0.025 };
export const modelNames = {
  cash: "Equity cash-flow scenario",
  ads: "Cash flow per ADS",
  dividend: "Dividend discount model",
  book: "Price to book",
  earnings: "Price to earnings",
};
export const modelBasis = {
  cash: "Operating cash flow less capital expenditure per share. Assumes flat net borrowing, with cash interest already reflected in operations. No enterprise-to-equity adjustment. Consolidated cash flow can include amounts attributable to other owners.",
  ads: "Issuer-translated USD operating cash flow less capital expenditure and financing interest, per year-end ADS. Assumes flat net borrowing and a constant translation rate.",
  dividend:
    "Reported annual common dividends per share. The linked filing identifies declared or paid amounts. The scenario assumes sustainable payouts and adequate capital. A cut or special dividend can materially change the result.",
  earnings:
    "Annual diluted earnings per share × selected P/E multiple. EPS uses the reported amount or same-filing diluted income and weighted shares. The market multiple reproduces the closing price. One-time items can distort earnings.",
  book: "Parent book equity per equivalent share. A user-selected multiple reflects possible premiums or discounts to book. It excludes unrecognised changes in business value.",
};

export function buildEquityModel(store: FactStore, ticker: string, fin: Financials, m: MarketFacts) {
  const cur = fin.annual.at(-1),
    price = m.lastClose,
    shares = fin.sharesOutstanding;
  if (
    !cur ||
    !price ||
    !price.source.end ||
    typeof price.value !== "number" ||
    price.value <= 0 ||
    fin.staleAnnual
  )
    return;
  const get = (id?: string) => (id ? store.get(id) : undefined);
  const period = "FY" + cur.fy;
  const inputs: Fact[] = [];
  const hasShares = !!shares && typeof shares.value === "number" && shares.value > 0;
  const canScale = !!m.marketCap && hasShares;
  const eps = get(cur.factIds.epsDiluted);
  const canUseEPS =
    fin.perShareEligible &&
    eps &&
    (eps.source.concept === "us-gaap:EarningsPerShareDiluted" || eps.source.kind === "computed") &&
    eps.source.end === cur.periodEnd &&
    eps.source.start === cur.periodStart &&
    eps.unit === "USD/share" &&
    typeof eps.value === "number" &&
    eps.value > 0;
  const canUseDividend =
    fin.perShareEligible && fin.dividend && typeof fin.dividend.value === "number" && fin.dividend.value > 0;
  let kind: EquityKind;
  if (fin.security === "ads" && fin.adsPriceEligible) kind = "ads";
  else if (fin.security === "insurance" && canScale) kind = "book";
  else if (fin.security === "bank" && canUseDividend) kind = "dividend";
  else if (
    canScale &&
    !fin.security?.match(/^(bank|insurance)$/) &&
    typeof cur.freeCashFlow === "number" &&
    cur.freeCashFlow > 0 &&
    typeof cur.capex === "number" &&
    cur.capex >= 0 &&
    get(cur.factIds.operatingCashFlow)?.source.concept?.startsWith("us-gaap:")
  )
    kind = "cash";
  else if (canUseDividend && (fin.preferPayout || !canUseEPS)) kind = "dividend";
  else if (canUseEPS) kind = "earnings";
  else if (canScale && fin.bookEligible) kind = "book";
  else return;
  let base: number;
  if (kind === "earnings") {
    if (!eps || typeof eps.value !== "number") return;
    inputs.push(eps);
    base = eps.value;
  } else if (kind === "dividend") {
    if (!fin.dividend || typeof fin.dividend.value !== "number") return;
    inputs.push(fin.dividend);
    base = fin.dividend.value;
  } else {
    if (!shares || typeof shares.value !== "number" || shares.value <= 0) return;
    const f = get(kind === "book" ? cur.factIds.equity : cur.factIds.freeCashFlow);
    if (!f || typeof f.value !== "number") return;
    if (kind === "cash" && !get(cur.factIds.operatingCashFlow)?.source.concept?.startsWith("us-gaap:"))
      return;
    if (
      kind !== "book" &&
      (!(typeof cur.capex === "number" && cur.capex >= 0) || cur.operatingCashFlow === undefined)
    )
      return;
    inputs.push(f);
    let amount = f.value;
    if (kind === "ads") {
      const paid = fin.financingInterest;
      if (!paid || typeof paid.value !== "number" || paid.source.end !== cur.periodEnd) return;
      amount -= paid.value;
      inputs.push(paid);
    }
    base = amount / shares.value;
    inputs.push(shares);
  }
  if (!Number.isFinite(base) || base <= 0) return;
  const key = ticker + ".equityModel.";
  const basis = store.addComputed(
    key + kind,
    modelNames[kind] + " · base per share",
    base,
    "USD/share",
    modelBasis[kind],
    inputs,
    period,
  )!;
  const growth =
    kind === "book" || kind === "earnings" ? undefined : impliedGrowth(base, price.value, EQUITY_RATES);
  if (kind === "earnings")
    store.addComputed(
      key + "pe",
      "Price to annual diluted earnings",
      price.value / base,
      "x",
      "Close / reported diluted EPS",
      [price, basis],
      period,
    );
  else if (kind === "book")
    store.addComputed(
      key + "pb",
      "Price to book",
      price.value / base,
      "x",
      "Close / parent book value per equivalent share",
      [price, basis],
      period,
    );
  else if (growth !== undefined)
    store.addComputed(
      key + "growth",
      "Growth implied by the " + modelNames[kind].toLowerCase(),
      growth,
      "percent",
      "Solve discounted per-share flows at 10% cost of equity, 10 forecast years and 2.5% terminal growth against the close",
      [price, basis],
      period,
    );
  return {
    kind,
    fy: cur.fy,
    base,
    price: price.value,
    priceDate: price.source.end,
    factIds: { base: basis.id, price: price.id },
    impliedGrowth: growth,
  } satisfies EquityModel;
}

// Validate both the stored result and its linked inputs before displaying
// any saved per-share scenario. The original filing remains unconfirmed.
export function validEquity(
  v: EquityModel,
  ticker: string,
  cur: AnnualRow | undefined,
  seen: Map<string, Fact>,
) {
  const basis = seen.get(v.factIds.base),
    price = seen.get(v.factIds.price);
  if (
    !cur ||
    cur.fy !== v.fy ||
    basis?.key !== ticker + ".equityModel." + v.kind ||
    basis.value !== v.base ||
    basis.unit !== "USD/share" ||
    basis.source.kind !== "computed" ||
    price?.key !== ticker + ".price.last" ||
    price.value !== v.price ||
    price.unit !== "USD/share" ||
    price.source.end !== v.priceDate ||
    price.source.kind !== "market-data" ||
    cur.periodEnd > v.priceDate ||
    v.impliedGrowth !==
      (v.kind === "book" || v.kind === "earnings" ? undefined : impliedGrowth(v.base, v.price, EQUITY_RATES))
  )
    return false;
  const inputs = (basis.source.inputs ?? []).map((id) => seen.get(id));
  const first = inputs[0],
    shares = inputs.at(-1);
  if (!first || typeof first.value !== "number") return false;
  if (v.kind === "earnings") {
    let supported =
      first.source.kind === "sec-xbrl" && first.source.concept === "us-gaap:EarningsPerShareDiluted";
    if (first.source.kind === "computed" && first.source.inputs?.length === 2) {
      const [income, weight] = first.source.inputs.map((id) => seen.get(id));
      supported =
        !!income &&
        !!weight &&
        income.source.concept === "us-gaap:NetIncomeLossAvailableToCommonStockholdersDiluted" &&
        income.unit === "USD" &&
        weight.source.concept === "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding" &&
        weight.unit === "shares" &&
        weight.id === cur.factIds.dilutedShares &&
        !!income.source.accession &&
        income.source.accession === weight.source.accession &&
        [income, weight].every(
          (f) =>
            f.source.kind === "sec-xbrl" &&
            f.source.start === cur.periodStart &&
            f.source.end === cur.periodEnd,
        ) &&
        typeof income.value === "number" &&
        typeof weight.value === "number" &&
        weight.value > 0 &&
        income.value / weight.value === first.value;
    }
    return (
      inputs.length === 1 &&
      first.id === cur.factIds.epsDiluted &&
      first.value === v.base &&
      first.value === cur.epsDiluted &&
      supported &&
      first.unit === "USD/share" &&
      first.source.start === cur.periodStart &&
      first.source.end === cur.periodEnd
    );
  }
  if (v.kind === "dividend")
    return (
      inputs.length === 1 &&
      first.key === ticker + ".dividend.FY" + cur.fy &&
      first.unit === "USD/share" &&
      first.value === v.base &&
      first.source.kind === "sec-xbrl" &&
      [
        "us-gaap:CommonStockDividendsPerShareDeclared",
        "us-gaap:CommonStockDividendsPerShareCashPaid",
      ].includes(first.source.concept ?? "") &&
      first.source.start === cur.periodStart &&
      first.source.end === cur.periodEnd
    );
  if (
    !shares ||
    typeof shares.value !== "number" ||
    shares.value <= 0 ||
    shares.unit !== "shares" ||
    !shares.source.end ||
    shares.source.end > v.priceDate ||
    !["sharesOutstanding", "equivalentShares", "adsEquivalent"].some((k) => shares.key === ticker + "." + k)
  )
    return false;
  if (v.kind === "book")
    return (
      inputs.length === 2 &&
      first.id === cur.factIds.equity &&
      first.unit === "USD" &&
      first.source.end === cur.periodEnd &&
      first.value === cur.equity &&
      first.value / shares.value === v.base
    );
  if (
    first.id !== cur.factIds.freeCashFlow ||
    cur.operatingCashFlow === undefined ||
    cur.capex === undefined ||
    first.value !== cur.operatingCashFlow - cur.capex
  )
    return false;
  if (v.kind === "ads") {
    const paid = inputs[1];
    return (
      inputs.length === 3 &&
      paid?.key === ticker + ".financingInterest" &&
      paid.unit === "USD" &&
      typeof paid.value === "number" &&
      paid.source.end === cur.periodEnd &&
      shares.key === ticker + ".adsEquivalent" &&
      (first.value - paid.value) / shares.value === v.base
    );
  }
  return inputs.length === 2 && first.value / shares.value === v.base;
}
