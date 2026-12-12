// Pure financial math. No model ever does arithmetic in this app: every ratio
// is computed here and unit-tested against hand-worked answers.

export const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function safeDiv(a: number | undefined, b: number | undefined): number | undefined {
  if (!isNum(a) || !isNum(b) || b === 0) return undefined;
  return a / b;
}

/** Simple growth from previous to current: (cur - prev) / |prev|. */
export function growth(cur: number | undefined, prev: number | undefined): number | undefined {
  if (!isNum(cur) || !isNum(prev) || prev === 0) return undefined;
  return (cur - prev) / Math.abs(prev);
}

/** Compound annual growth rate over `years`. Undefined if either end is not positive. */
export function cagr(end: number | undefined, start: number | undefined, years: number): number | undefined {
  if (!isNum(end) || !isNum(start) || start <= 0 || end <= 0 || years <= 0) return undefined;
  return Math.pow(end / start, 1 / years) - 1;
}

export function average(a: number | undefined, b: number | undefined): number | undefined {
  if (isNum(a) && isNum(b)) return (a + b) / 2;
  return isNum(a) ? a : isNum(b) ? b : undefined;
}

/** Return on an average balance: numerator / ((opening + closing) / 2). */
export function returnOnAverage(num: number | undefined, closing: number | undefined, opening: number | undefined) {
  const avg = average(closing, opening);
  if (!isNum(avg) || avg <= 0) return undefined;
  return safeDiv(num, avg);
}

export interface PriceSeriesPoint {
  date: string;
  close: number;
}

/** Annualised volatility of daily log returns (sample standard deviation x sqrt(252)). */
export function annualisedVolatility(prices: PriceSeriesPoint[]): number | undefined {
  if (prices.length < 3) return undefined;
  const r: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i - 1].close > 0 && prices[i].close > 0) r.push(Math.log(prices[i].close / prices[i - 1].close));
  }
  if (r.length < 2) return undefined;
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  const variance = r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(variance) * Math.sqrt(252);
}

/** Largest peak-to-trough fall, as a negative fraction (e.g. -0.35). */
export function maxDrawdown(prices: PriceSeriesPoint[]): number | undefined {
  if (prices.length < 2) return undefined;
  let peak = prices[0].close;
  let worst = 0;
  for (const p of prices) {
    if (p.close > peak) peak = p.close;
    const dd = p.close / peak - 1;
    if (dd < worst) worst = dd;
  }
  return worst;
}

/** Total return between the first and last close in the window. */
export function periodReturn(prices: PriceSeriesPoint[]): number | undefined {
  if (prices.length < 2) return undefined;
  return growth(prices[prices.length - 1].close, prices[0].close);
}

export function highLow(prices: PriceSeriesPoint[]): { high: number; low: number } | undefined {
  if (!prices.length) return undefined;
  let high = -Infinity;
  let low = Infinity;
  for (const p of prices) {
    high = Math.max(high, p.close);
    low = Math.min(low, p.close);
  }
  return { high, low };
}

/** Keeps the last `days` calendar days of a price series. */
export function lastNDays(prices: PriceSeriesPoint[], days: number): PriceSeriesPoint[] {
  if (!prices.length) return [];
  const end = Date.parse(prices[prices.length - 1].date);
  const cutoff = end - days * 86_400_000;
  return prices.filter((p) => Date.parse(p.date) >= cutoff);
}

/** Sum of the last four discrete quarters, only if they are consecutive (no gap over ~100 days). */
export function trailingFour(quarters: { end: string; value: number }[]): { value: number; ends: string[] } | undefined {
  if (quarters.length < 4) return undefined;
  const last = quarters.slice(-4);
  for (let i = 1; i < 4; i++) {
    const gap = (Date.parse(last[i].end) - Date.parse(last[i - 1].end)) / 86_400_000;
    if (gap < 75 || gap > 105) return undefined;
  }
  return { value: last.reduce((s, q) => s + q.value, 0), ends: last.map((q) => q.end) };
}
