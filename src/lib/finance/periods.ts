import type { AnnualRow } from "../types";

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
export function adjacent(a: string, b: string) {
  return daysBetween(a, b) === 1;
}
export function consecutive(previous?: AnnualRow, current?: AnnualRow) {
  if (!previous || !current || current.fy - previous.fy !== 1) return false;
  const span = daysBetween(previous.periodEnd, current.periodEnd);
  return span >= 340 && span <= 380 && (!current.periodStart || adjacent(previous.periodEnd, current.periodStart));
}
