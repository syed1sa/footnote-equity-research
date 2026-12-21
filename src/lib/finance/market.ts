import type { CompanyProfile, Fact } from "../types";
import type { FactStore } from "../facts";
import { clean, type PriceResult } from "../market/prices";
import type { Financials } from "./statements";
import { daysBetween } from "../sec/xbrl";
import { annualisedVolatility, highLow, lastNDays, maxDrawdown, periodReturn, isNum, safeDiv } from "./math";
import type { MarketFacts } from "../writer/context";

export function computeMarketFacts(
  store: FactStore,
  profile: CompanyProfile,
  fin: Financials,
  priceData: PriceResult | undefined,
  keyPrefix = "",
): MarketFacts {
  const t = keyPrefix + profile.ticker;
  const m: MarketFacts = {};
  if (!priceData) return m;
  const pts = clean(priceData.points),
    last = pts.at(-1);
  const warn = (message: string) => {
    fin.warnings.push(profile.ticker + " · " + message);
    return m;
  };
  if (!last) return warn("No usable closing prices.");
  const asOf = priceData.asOf ?? new Date().toISOString().slice(0, 10);
  const age = daysBetween(last.date, asOf);
  if (priceData.fallback)
    warn(
      "Fallback provider " +
        priceData.provider +
        " supplied a close from " +
        last.date +
        " (" +
        age +
        " days old).",
    );
  if (priceData.currency !== "USD" || priceData.basis !== "raw")
    return warn("Quote currency or adjustment basis unconfirmed. Valuation withheld.");
  const src = {
    kind: "market-data" as const,
    provider: priceData.provider,
    url: priceData.url,
    end: last.date,
    title: "USD close on " + last.date,
  };
  m.lastClose = store.add(
    t + ".price.last",
    "Last closing price",
    last.close,
    "USD/share",
    src,
    "close on " + last.date,
  );
  if (age < 0 || age > 7 || !Number.isFinite(age))
    return warn("Quote is stale or outside the reporting window. Updated prices required.");
  const year = lastNDays(pts, 365);
  const complete =
    year.length >= 200 &&
    daysBetween(year[0].date, last.date) >= 358 &&
    year.every((p, i) => !i || daysBetween(year[i - 1].date, p.date) <= 10);
  const adjusted = year.every((p) => isNum(p.adjusted) && p.adjusted > 0);
  const splits = [
    ...(priceData.splitDates ?? []),
    ...year.filter((p) => p.split && p.split !== 1).map((p) => p.date),
  ];
  const disrupted = year.some((p, i) => i > 0 && Math.abs(p.close / year[i - 1].close - 1) > 0.45);
  if (complete && (adjusted || (!disrupted && !splits.some((d) => d >= year[0].date)))) {
    const series = year.map((p) => ({ date: p.date, close: adjusted ? p.adjusted! : p.close }));
    const basis = adjusted ? "provider-adjusted" : "unadjusted price only, dividends excluded";
    const period = year[0].date + " to " + last.date;
    const seriesFact = store.add(
      t + ".price.history",
      "Daily USD history",
      basis,
      "text",
      { ...src, start: year[0].date, title: basis, series },
      period,
    );
    const hl = highLow(series)!;
    const metric = (
      name: string,
      label: string,
      value: number | undefined,
      formula: string,
      unit: "USD/share" | "percent" = "percent",
    ) =>
      store.addComputed(
        t + ".price." + name,
        label,
        value,
        unit,
        formula + " · " + basis,
        [seriesFact],
        period,
      );
    m.high52 = metric("high52", "52-week high (close)", hl.high, "Maximum daily close", "USD/share");
    m.low52 = metric("low52", "52-week low (close)", hl.low, "Minimum daily close", "USD/share");
    m.return1y = metric("return1y", "One-year return", periodReturn(series), "Last / first close − 1");
    m.volatility = metric(
      "vol1y",
      "Annualised volatility",
      annualisedVolatility(series),
      "Sample standard deviation of log returns × √252",
    );
    m.maxDrawdown = metric(
      "mdd1y",
      "Maximum drawdown",
      maxDrawdown(series),
      "Minimum of daily close / running peak − 1",
    );
  } else warn("One-year statistics withheld. Check history length, gaps and corporate actions.");
  const shares = fin.sharesOutstanding;
  const shareDate = shares?.source.end;
  const cur = fin.annual.at(-1);
  if (
    !cur ||
    fin.staleAnnual ||
    daysBetween(cur.periodEnd, last.date) > 465 ||
    cur.periodEnd > last.date ||
    [fin.latestBalance?.end, fin.ttm.revenue?.source.end, fin.ttm.netIncome?.source.end].some(
      (d) => d && d > last.date,
    )
  )
    return warn("Annual data and quote dates are incompatible.");
  // A filed per-share amount can support a direct scenario without an
  // aggregate share count. Do not use it after a possible stock split.
  const plainListing =
    profile.tickers?.length === 1 &&
    profile.tickers[0] === profile.ticker &&
    !/\b(?:ADR|ADS|depositary|depository|warrant|preferred|class [a-z])\b/i.test(profile.name);
  // A former foreign filer may have moved to US GAAP. The current
  // annual form controls the basis, regardless of older 20-F filings.
  const annualForm = profile.filings.find((f) => ["10-K", "10-KT", "20-F", "40-F"].includes(f.form));
  const supportedExchange = ["nasdaq", "nyse", "nyse american", "cboe"].includes(
    profile.exchange?.toLowerCase() ?? "",
  );
  const domestic =
    !!profile.sic &&
    supportedExchange &&
    annualForm?.form === "10-K" &&
    annualForm.reportDate === cur.periodEnd;
  if (domestic && splits.some((d) => d > cur.periodEnd))
    warn(
      "The price feed flags a split or distribution after the annual statement. Annual per-share amounts cannot be compared to this close without a verified adjustment.",
    );
  fin.perShareEligible =
    domestic &&
    (plainListing || (!!fin.commonListing && !!profile.tickers?.includes(profile.ticker))) &&
    !splits.some((d) => d > cur.periodEnd) &&
    !pts.some((p, i) => i > 0 && p.date > cur.periodEnd && Math.abs(p.close / pts[i - 1].close - 1) > 0.45);
  if (
    !shares ||
    !isNum(shares.value) ||
    !shareDate ||
    (fin.security !== "ads" && daysBetween(shareDate, last.date) > 150) ||
    shares.value <= 0 ||
    shareDate > last.date ||
    splits.some((d) => d > shareDate) ||
    pts.some((p, i) => i > 0 && p.date > shareDate && Math.abs(p.close / pts[i - 1].close - 1) > 0.45)
  )
    return warn(
      "Share count missing, ambiguous, stale or affected by a possible split. Market capitalisation withheld.",
    );
  if (
    (!fin.security && (profile.tickers?.length ?? 0) > 1) ||
    (profile.tickers?.length && !profile.tickers.includes(profile.ticker)) ||
    (!fin.security && /\b(?:ADR|ADS|depositary|depository|class [a-z])\b/i.test(profile.name)) ||
    (fin.security !== "ads" && !!annualForm && /^(20-F|40-F|10-KT)$/.test(annualForm.form)) ||
    !profile.sic ||
    (/^6/.test(profile.sic) && fin.security !== "bank" && fin.security !== "insurance") ||
    !supportedExchange
  )
    return warn("Market capitalisation withheld for this sector, listing, share class or reporting basis.");
  if (fin.security === "ads") {
    fin.adsPriceEligible = shareDate === cur.periodEnd;
    return m;
  }
  m.marketCap = store.addComputed(
    t + ".marketCap",
    "Market capitalisation",
    last.close * shares.value,
    "USD",
    fin.security === "equivalent" || fin.security === "insurance"
      ? "USD close × economically equivalent shares"
      : "USD close × cover-page shares",
    [m.lastClose, shares],
    "on " + last.date,
  );
  if (fin.security === "bank" || fin.security === "insurance") return m;
  const earnings = fin.ttm.netIncome ?? store.get(cur.factIds.netIncome ?? "");
  const sales = fin.ttm.revenue ?? store.get(cur.factIds.revenue ?? "");
  const mc = m.marketCap!.value as number;
  for (const [key, label, f] of [
    ["pe", "Price to earnings", earnings],
    ["ps", "Price to sales", sales],
  ] as const) {
    if (f && isNum(f.value) && f.value > 0)
      m[key] = store.addComputed(
        t + "." + key,
        label + " (" + f.period + ")",
        mc / f.value,
        "x",
        "Market value / " + f.label,
        [m.marketCap, f],
        "on " + last.date,
      );
  }
  const flow: Fact | undefined = store.get(cur.factIds.freeCashFlow ?? "");
  m.fcfYield = store.addComputed(
    t + ".fcfYield",
    "Cash flow less capex yield",
    safeDiv(flow?.value as number, mc),
    "percent",
    "Operating cash flow less capex / market value",
    [flow, m.marketCap],
    flow?.period,
  );
  return m;
}
