import type { Fact, Source, Unit } from "./types";

/**
 * A ledger of every number the report is allowed to use. Agents add facts;
 * the writer only sees facts by id; the fact-checker verifies the note
 * against this ledger.
 */
export class FactStore {
  private facts = new Map<string, Fact>();
  private byKey = new Map<string, string>();
  private counter = 0;

  add(key: string, label: string, value: number | string, unit: Unit, source: Source, period?: string): Fact {
    const existing = this.byKey.get(key);
    if (existing) {
      const before = this.facts.get(existing)!;
      if (
        before.value !== value ||
        before.unit !== unit ||
        before.period !== period ||
        before.label !== label ||
        JSON.stringify(before.source) !== JSON.stringify(source)
      ) {
        throw new Error(`Conflicting observations for ${key}`);
      }
      return before;
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new Error(`Refusing to store non-finite value for ${key}`);
    }
    this.counter += 1;
    const fact: Fact = { id: `F${this.counter}`, key, label, value, unit, period, source };
    this.facts.set(fact.id, fact);
    this.byKey.set(key, fact.id);
    return fact;
  }

  /** Adds a computed fact (a ratio or growth rate) that links to its inputs. */
  addComputed(
    key: string,
    label: string,
    value: number | undefined,
    unit: Unit,
    formula: string,
    inputs: (Fact | string | undefined)[],
    period?: string,
    dates?: Pick<Source, "start" | "end">,
  ): Fact | undefined {
    if (value === undefined || !Number.isFinite(value)) return undefined;
    if (!inputs.length || inputs.some((v) => v === undefined)) return undefined;
    const inputIds = inputs
      .filter((x): x is Fact | string => x !== undefined)
      .map((x) => (typeof x === "string" ? x : x.id));
    const refs = inputIds.map((id) => this.get(id));
    if (refs.some((f) => !f)) return undefined;
    if (!dates) {
      const starts = refs
        .map((f) => f?.source.start ?? f?.source.end)
        .filter((v): v is string => !!v)
        .sort();
      const ends = refs
        .map((f) => f?.source.end)
        .filter((v): v is string => !!v)
        .sort();
      if (ends.length === refs.length) dates = { start: starts[0], end: ends.at(-1) };
    }
    return this.add(
      key,
      label,
      value,
      unit,
      { kind: "computed", provider: "Computed in code", title: label, formula, inputs: inputIds, ...dates },
      period,
    );
  }

  get(id: string): Fact | undefined {
    return this.facts.get(id);
  }

  getByKey(key: string): Fact | undefined {
    const id = this.byKey.get(key);
    return id ? this.facts.get(id) : undefined;
  }

  all(): Fact[] {
    return [...this.facts.values()];
  }
}

/** Renders a fact value the way a reader expects to see it. */
export function formatFactValue(f: Pick<Fact, "value" | "unit">): string {
  if (typeof f.value === "string") return f.value;
  return formatValue(f.value, f.unit);
}

export function formatValue(v: number, unit: Unit): string {
  switch (unit) {
    case "USD":
      return formatMoney(v);
    case "USD/share":
      return (v < 0 ? "-$" : "$") + Math.abs(v).toFixed(2);
    case "percent":
      return `${(v * 100).toFixed(1)}%`;
    case "x":
      return `${v.toFixed(1)}x`;
    case "ratio":
      return v.toFixed(2);
    case "shares":
      return formatCompact(v);
    case "count":
      return String(Math.round(v));
    default:
      return String(v);
  }
}

export function formatMoney(v: number): string {
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  return `${sign}$${a.toFixed(2)}`;
}

export function formatCompact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e12) return `${(v / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toFixed(0);
}
