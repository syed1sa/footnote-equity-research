import { fetchCached } from "../http";
import { secHeaders } from "./edgar";
import type { CompanyProfile, FilingRef } from "../types";
import { daysBetween } from "../finance/periods";

// The submissions feed supplies only the document path. Do not follow links
// from its contents or forward our SEC identity to a different host.
export async function loadInline(profile: CompanyProfile, filing: FilingRef) {
  const url = new URL(filing.url);
  const folder =
    "/Archives/edgar/data/" + Number(profile.cik) + "/" + filing.accession.replace(/-/g, "") + "/";
  if (
    url.origin !== "https://www.sec.gov" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\d{10}-\d{2}-\d{6}$/.test(filing.accession) ||
    !url.pathname.startsWith(folder) ||
    !/^[a-z0-9_.-]+\.html?$/i.test(url.pathname.slice(folder.length))
  )
    throw Error("Invalid filing link");
  return fetchCached<string>(url.href, {
    as: "text",
    headers: secHeaders(),
    timeoutMs: 45000,
    revalidate: 3600,
  });
}

function attributes(s: string) {
  const a: Record<string, string> = Object.create(null);
  for (const m of s.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) a[m[1].toLowerCase()] = m[2];
  return a;
}
export interface InlineNumber {
  concept: string;
  end: string;
  start?: string;
  member: string;
  unit: string;
  value: number;
}
// Narrow reader for SEC numeric inline XBRL. Reject unknown units, issuer
// mismatches, dimensional totals and unrecognised numeric transformations.
export function readInline(html: string, cik: string, concepts: Set<string>): InlineNumber[] {
  if (html.length > 24_000_000 || !Number(cik)) return [];
  const units = new Map<string, string>();
  for (const m of html.matchAll(/<xbrli:unit\b([^>]*)>([\s\S]*?)<\/xbrli:unit>/gi)) {
    const measures = Array.from(
      m[2].matchAll(/<xbrli:measure>\s*([^<\s]+)\s*<\/xbrli:measure>/gi),
      (x) => x[1],
    );
    if (measures.length === 1 && /^(iso4217:[A-Z]{3}|xbrli:shares)$/.test(measures[0]))
      units.set(attributes(m[1]).id, measures[0].split(":")[1]);
    else if (
      measures.length === 2 &&
      measures[0] === "iso4217:USD" &&
      measures[1] === "xbrli:shares" &&
      /<xbrli:unitNumerator\b[^>]*>\s*<xbrli:measure>\s*iso4217:USD\s*<\/xbrli:measure>/i.test(m[2]) &&
      /<xbrli:unitDenominator\b[^>]*>\s*<xbrli:measure>\s*xbrli:shares\s*<\/xbrli:measure>/i.test(m[2])
    )
      units.set(attributes(m[1]).id, "USD/shares");
  }
  const contexts = new Map<string, { end: string; start?: string; member: string }>();
  for (const m of html.matchAll(/<xbrli:context\b([^>]*)>([\s\S]*?)<\/xbrli:context>/gi)) {
    const id = attributes(m[1]).id,
      body = m[2];
    const entity = body.match(/<xbrli:identifier\b[^>]*>\s*(\d+)\s*</i)?.[1];
    const end = body.match(/<xbrli:(?:instant|endDate)>\s*(\d{4}-\d\d-\d\d)\s*</i)?.[1];
    const start = body.match(/<xbrli:startDate>\s*(\d{4}-\d\d-\d\d)\s*</i)?.[1];
    const members = [...body.matchAll(/<xbrldi:explicitMember\b[^>]*>\s*([^<\s]+)\s*</gi)];
    if (
      !id ||
      Number(entity) !== Number(cik) ||
      !end ||
      members.length > 1 ||
      /typedMember|<xbrli:scenario/i.test(body)
    )
      continue;
    if (/<xbrli:segment/i.test(body) && !members.length) continue;
    if (contexts.has(id)) return [];
    contexts.set(id, { end, start, member: members[0]?.[1] ?? "" });
  }
  const rows: InlineNumber[] = [];
  for (const m of html.matchAll(/<ix:nonfraction\b([^>]*?)>([\s\S]*?)<\/ix:nonfraction>/gi)) {
    const a = attributes(m[1]),
      ctx = contexts.get(a.contextref),
      unit = units.get(a.unitref);
    if (!ctx || !unit || !concepts.has(a.name) || a["xsi:nil"] || a.continuedat || /ix:exclude/i.test(m[2]))
      continue;
    const scale = Number(a.scale ?? 0),
      raw = m[2].replace(/<[^>]*>/g, "").trim();
    if (
      !Number.isInteger(scale) ||
      scale < 0 ||
      scale > 12 ||
      !/^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(raw) ||
      (a.format && !/:(?:num-dot-decimal|numdotdecimal)$/i.test(a.format)) ||
      (a.sign && a.sign !== "-")
    )
      continue;
    const value = Number(raw.replaceAll(",", "")) * 10 ** scale * (a.sign === "-" ? -1 : 1);
    if (Number.isFinite(value)) rows.push({ ...ctx, unit, concept: a.name, value });
  }
  return rows;
}

export function reported(
  rows: InlineNumber[],
  concept: string,
  end: string,
  unit: string,
  flow: boolean,
  member = "",
) {
  const found = rows.filter(
    (r) =>
      r.concept === concept &&
      r.member === member &&
      r.unit === unit &&
      r.end === end &&
      (flow ? r.start && daysBetween(r.start, r.end) >= 340 && daysBetween(r.start, r.end) <= 380 : !r.start),
  );
  if (found.length && found.every((r) => r.value === found[0].value && r.start === found[0].start))
    return found[0];
}

// The ticker list can contain several preferred series, bonds and warrants.
// Require the exact requested ticker and common-stock title in the same
// issuer context. Class-specific diluted figures are never added together.
export function commonTitle(html: string, cik: string, ticker: string) {
  if (html.length > 24_000_000 || !(+cik > 0)) return;
  const ids = new Set<string>(),
    common = new Map<string, string>(),
    symbols = new Set<string>();
  for (const m of html.matchAll(/<xbrli:context\b([^>]*)>([\s\S]*?)<\/xbrli:context>/gi)) {
    const ctx = attributes(m[1]).id;
    if (ctx && Number(m[2].match(/<xbrli:identifier\b[^>]*>\s*(\d+)\s*</i)?.[1]) === +cik) ids.add(ctx);
  }
  for (const m of html.matchAll(/<ix:nonNumeric\b([^>]*?)>([\s\S]*?)<\/ix:nonNumeric>/gi)) {
    const a = attributes(m[1]),
      ctx = a.contextref;
    if (!ids.has(ctx) || a["xsi:nil"] || a.continuedat || /ix:exclude/i.test(m[2])) continue;
    const v = m[2]
      .replace(/<[^>]*>/g, "")
      .replace(/&#160;|&nbsp;|\s+/g, " ")
      .trim();
    // Brown-Forman uses BFA/BFB in its filings and BF-A/BF-B in the SEC ticker directory.
    const symbol = +cik === 14693 && /^BF[AB]$/.test(v) ? "BF-" + v[2] : v.toUpperCase().replace(".", "-");
    if (a.name === "dei:TradingSymbol" && symbol === ticker) symbols.add(ctx);
    if (
      a.name === "dei:Security12bTitle" &&
      /\b(?:common|ordinary)\s+(?:stock|shares?)\b/i.test(v) &&
      !/preferred|preference|depositary|debenture|units?\b|warrants?|\bnotes?\b|rights? to|bonds?/i.test(v)
    ) {
      if (common.has(ctx) && common.get(ctx) !== v) return;
      common.set(ctx, v);
    }
  }
  const titles = new Set([...symbols].map((id) => common.get(id)).filter(Boolean));
  if (titles.size === 1) return [...titles][0];
}
export function listsCommon(html: string, cik: string, ticker: string) {
  return !!commonTitle(html, cik, ticker);
}
