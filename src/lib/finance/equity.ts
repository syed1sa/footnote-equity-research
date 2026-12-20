import type { FactStore } from "../facts";
import type { Fact, AnnualRow } from "../types";
import type { Financials } from "./statements";
import type { MarketFacts } from "../writer/context";
import { impliedGrowth } from "./valuation";

export type EquityKind = "cash" | "ads" | "dividend" | "book";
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
};
export const modelBasis = {
  cash: "Operating cash flow less capital expenditure per share. Assumes flat net borrowing, with cash interest already reflected in operations. No enterprise-to-equity adjustment.",
  ads: "Issuer-translated USD operating cash flow less capital expenditure and financing interest, per year-end ADS. Assumes flat net borrowing and a constant translation rate.",
  dividend:
    "Annual common dividends declared per share. Assumes the bank can sustain the selected payout path and meet future capital requirements.",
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
    !(m.marketCap || fin.adsPriceEligible) ||
    !shares ||
    typeof shares.value !== "number" ||
    shares.value <= 0
  )
    return;
  const kind: EquityKind =
    fin.security === "bank"
      ? "dividend"
      : fin.security === "insurance"
        ? "book"
        : fin.security === "ads"
          ? "ads"
          : "cash";
  const get = (id?: string) => (id ? store.get(id) : undefined);
  const period = "FY" + cur.fy;
  const inputs: Fact[] = [];
  let base: number;
  if (kind === "dividend") {
    if (!fin.dividend || typeof fin.dividend.value !== "number") return;
    inputs.push(fin.dividend);
    base = fin.dividend.value;
  } else {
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
  const growth = kind === "book" ? undefined : impliedGrowth(base, price.value, EQUITY_RATES);
  if (kind === "book")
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
    v.impliedGrowth !== (v.kind === "book" ? undefined : impliedGrowth(v.base, v.price, EQUITY_RATES))
  )
    return false;
  const inputs = (basis.source.inputs ?? []).map((id) => seen.get(id));
  const first = inputs[0],
    shares = inputs.at(-1);
  if (!first || typeof first.value !== "number") return false;
  if (v.kind === "dividend")
    return (
      inputs.length === 1 &&
      first.key === ticker + ".dividend.FY" + cur.fy &&
      first.unit === "USD/share" &&
      first.value === v.base &&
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
    return inputs.length === 2 && first.id === cur.factIds.equity && first.value / shares.value === v.base;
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
