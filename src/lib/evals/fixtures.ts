// Offline fixtures in the exact shape SEC EDGAR returns. "ACME" is a made-up
// company whose numbers were chosen so every ratio can be worked out by hand.
// The traps (a restated year, a concept switch, a quarter inside a 10-K, a
// balance sheet from a 10-Q) mirror real quirks in EDGAR data.

import type { CompanyFactsFile, SubmissionsFile, XbrlPoint } from "../sec/edgar";
import type { DataSources } from "../pipeline";
import type { PricePoint } from "../types";

const M = 1_000_000;

type P = Omit<XbrlPoint, "val"> & { val: number };
const pt = (
  val: number,
  end: string,
  form: string,
  filed: string,
  accn: string,
  start?: string,
  fp?: string,
): P => ({
  val,
  end,
  form,
  filed,
  accn,
  ...(start ? { start } : {}),
  fp,
});

const K22 = ["0000000001-22-000010", "2022-02-18"] as const;
const K23 = ["0000000001-23-000010", "2023-02-17"] as const;
const K24 = ["0000000001-24-000010", "2024-02-20"] as const;
const K25 = ["0000000001-25-000010", "2025-02-20"] as const;
const K26 = ["0000000001-26-000010", "2026-02-19"] as const;
const Q = {
  q1_25: ["0000000001-25-000020", "2025-04-28"],
  q2_25: ["0000000001-25-000030", "2025-07-28"],
  q3_25: ["0000000001-25-000040", "2025-10-27"],
  q1_26: ["0000000001-26-000020", "2026-04-27"],
  q2_26: ["0000000001-26-000030", "2026-07-27"],
  q3_26: ["0000000001-26-000040", "2026-10-26"],
} as const;

const K_FOR: Record<number, readonly [string, string]> = { 2021: K22, 2022: K23, 2023: K24, 2024: K25, 2025: K26 };
const FY = (y: number) => [`${y}-01-01`, `${y}-12-31`] as const;
const ann = (val: number, y: number, k: readonly [string, string]) =>
  pt(val * M, FY(y)[1], "10-K", k[1], k[0], FY(y)[0], "FY");
const inst = (val: number, y: number, k: readonly [string, string]) =>
  pt(val * M, `${y}-12-31`, "10-K", k[1], k[0]);
const qtr = (val: number, start: string, end: string, k: readonly [string, string]) =>
  pt(val * M, end, "10-Q", k[1], k[0], start);

export function acmeFacts(scale = 1): CompanyFactsFile {
  const s = (v: number) => v * scale;
  const usd = (points: P[]) => ({ units: { USD: points } });
  // Each year's own 10-K; FY2024 and FY2025 also appear in the FY2025 10-K below.
  const hist = (vals: Record<number, number>, kind: "flow" | "instant") =>
    Object.entries(vals).map(([y, v]) =>
      kind === "flow" ? ann(s(v), Number(y), K_FOR[Number(y)]) : inst(s(v), Number(y), K_FOR[Number(y)]),
    );
  const q24 = [
    ["0000000001-24-000020", "2024-04-29"],
    ["0000000001-24-000030", "2024-07-29"],
    ["0000000001-24-000040", "2024-10-28"],
  ] as const;
  return {
    cik: 1,
    entityName: "Acme Analytics Inc.",
    facts: {
      dei: {
        EntityCommonStockSharesOutstanding: {
          units: {
            shares: [
              pt(98_000_000, "2026-07-20", "10-Q", Q.q2_26[1], Q.q2_26[0]),
              pt(100_000_000 * scale, "2026-10-20", "10-Q", Q.q3_26[1], Q.q3_26[0]),
            ],
          },
        },
      },
      "us-gaap": {
        // Old revenue concept for FY2021-FY2022.
        SalesRevenueNet: usd([ann(s(800), 2021, K22), ann(s(800), 2021, K23), ann(s(900), 2022, K23)]),
        // New concept from FY2023; FY2023 was restated from 1000 to 1010 in the next 10-K.
        RevenueFromContractWithCustomerExcludingAssessedTax: usd([
          ann(s(1000), 2023, K24),
          ann(s(1010), 2023, K25),
          ann(s(1200), 2024, K25),
          ann(s(1200), 2024, K26),
          ann(s(1500), 2025, K26),
          qtr(s(270), "2024-01-01", "2024-03-31", q24[0]),
          qtr(s(290), "2024-04-01", "2024-06-30", q24[1]),
          qtr(s(310), "2024-07-01", "2024-09-30", q24[2]),
          qtr(s(870), "2024-01-01", "2024-09-30", q24[2]),
          // Trap: a fourth-quarter figure disclosed inside the 10-K. Not annual.
          pt(s(430) * M, "2025-12-31", "10-K", K26[1], K26[0], "2025-10-01"),
          qtr(s(330), "2025-01-01", "2025-03-31", Q.q1_25),
          qtr(s(360), "2025-04-01", "2025-06-30", Q.q2_25),
          qtr(s(380), "2025-07-01", "2025-09-30", Q.q3_25),
          qtr(s(1070), "2025-01-01", "2025-09-30", Q.q3_25),
          qtr(s(450), "2026-01-01", "2026-03-31", Q.q1_26),
          qtr(s(480), "2026-04-01", "2026-06-30", Q.q2_26),
          qtr(s(500), "2026-07-01", "2026-09-30", Q.q3_26),
          qtr(s(1430), "2026-01-01", "2026-09-30", Q.q3_26),
        ]),
        CostOfRevenue: usd([
          ...hist({ 2021: 360, 2022: 400, 2023: 440 }, "flow"),
          ann(s(500), 2024, K26),
          ann(s(600), 2025, K26),
        ]),
        OperatingIncomeLoss: usd([
          ...hist({ 2021: 160, 2022: 190, 2023: 250 }, "flow"),
          ann(s(330), 2024, K26),
          ann(s(450), 2025, K26),
        ]),
        NetIncomeLoss: usd([
          ...hist({ 2021: 120, 2022: 140, 2023: 180 }, "flow"),
          qtr(s(55), "2024-01-01", "2024-03-31", q24[0]),
          qtr(s(58), "2024-04-01", "2024-06-30", q24[1]),
          qtr(s(62), "2024-07-01", "2024-09-30", q24[2]),
          qtr(s(175), "2024-01-01", "2024-09-30", q24[2]),
          ann(s(240), 2024, K26),
          ann(s(360), 2025, K26),
          qtr(s(80), "2025-01-01", "2025-03-31", Q.q1_25),
          qtr(s(85), "2025-04-01", "2025-06-30", Q.q2_25),
          qtr(s(90), "2025-07-01", "2025-09-30", Q.q3_25),
          qtr(s(255), "2025-01-01", "2025-09-30", Q.q3_25),
          qtr(s(100), "2026-01-01", "2026-03-31", Q.q1_26),
          qtr(s(110), "2026-04-01", "2026-06-30", Q.q2_26),
          qtr(s(120), "2026-07-01", "2026-09-30", Q.q3_26),
        ]),
        EarningsPerShareDiluted: {
          units: {
            "USD/shares": [
              ...[2021, 2022, 2023].map((y) =>
                pt(
                  [1.2, 1.4, 1.8][y - 2021] * scale,
                  `${y}-12-31`,
                  "10-K",
                  K_FOR[y][1],
                  K_FOR[y][0],
                  `${y}-01-01`,
                  "FY",
                ),
              ),
              pt(2.4 * scale, "2024-12-31", "10-K", K26[1], K26[0], "2024-01-01", "FY"),
              pt(3.6 * scale, "2025-12-31", "10-K", K26[1], K26[0], "2025-01-01", "FY"),
            ],
          },
        },
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: {
            shares: [2021, 2022, 2023, 2024, 2025].map((y) =>
              pt(100_000_000, `${y}-12-31`, "10-K", K_FOR[y][1], K_FOR[y][0], `${y}-01-01`, "FY"),
            ),
          },
        },
        NetCashProvidedByUsedInOperatingActivities: usd([
          ...hist({ 2021: 190, 2022: 220, 2023: 290, 2024: 380 }, "flow"),
          ann(s(500), 2025, K26),
        ]),
        PaymentsToAcquirePropertyPlantAndEquipment: usd([
          ...hist({ 2021: 60, 2022: 70, 2023: 85, 2024: 100 }, "flow"),
          ann(s(120), 2025, K26),
        ]),
        ResearchAndDevelopmentExpense: usd([
          ...hist({ 2021: 90, 2022: 100, 2023: 115, 2024: 130 }, "flow"),
          ann(s(150), 2025, K26),
        ]),
        Assets: usd([
          ...hist({ 2021: 1700, 2022: 1950, 2023: 2250 }, "instant"),
          inst(s(2600), 2024, K26),
          inst(s(3000), 2025, K26),
          // Trap: a balance sheet from a 10-Q must not be read as a year end.
          pt(s(3300) * M, "2026-09-30", "10-Q", Q.q3_26[1], Q.q3_26[0]),
        ]),
        LiabilitiesAndStockholdersEquity: usd([
          ...hist({ 2021: 1700, 2022: 1950, 2023: 2250 }, "instant"),
          inst(s(2600), 2024, K26),
          inst(s(3000), 2025, K26),
        ]),
        StockholdersEquity: usd([
          ...hist({ 2021: 1000, 2022: 1150, 2023: 1350 }, "instant"),
          inst(s(1600), 2024, K26),
          inst(s(1800), 2025, K26),
        ]),
        AssetsCurrent: usd([
          ...hist({ 2021: 800, 2022: 900, 2023: 1050, 2024: 1200 }, "instant"),
          inst(s(1400), 2025, K26),
        ]),
        LiabilitiesCurrent: usd([
          ...hist({ 2021: 450, 2022: 500, 2023: 560, 2024: 640 }, "instant"),
          inst(s(700), 2025, K26),
        ]),
        CashAndCashEquivalentsAtCarryingValue: usd([
          ...hist({ 2021: 260, 2022: 300, 2023: 380, 2024: 420 }, "instant"),
          inst(s(500), 2025, K26),
          pt(s(500) * M, "2026-09-30", "10-Q", Q.q3_26[1], Q.q3_26[0]),
        ]),
        // The interim bridge is independent of annual flows.
        LongTermDebtCurrent: usd([inst(0, 2025, K26), pt(0, "2026-09-30", "10-Q", Q.q3_26[1], Q.q3_26[0])]),
        ShortTermBorrowings: usd([inst(0, 2025, K26), pt(0, "2026-09-30", "10-Q", Q.q3_26[1], Q.q3_26[0])]),
        InterestPaidNet: usd([ann(s(20), 2025, K26)]),
        LongTermDebtNoncurrent: usd([
          ...hist({ 2021: 500, 2022: 480, 2023: 450, 2024: 420 }, "instant"),
          inst(s(400), 2025, K26),
          pt(s(400) * M, "2026-09-30", "10-Q", Q.q3_26[1], Q.q3_26[0]),
        ]),
      },
    },
  };
}

export const ACME_GOLDEN = {
  revenue: { 2021: 800 * M, 2022: 900 * M, 2023: 1010 * M, 2024: 1200 * M, 2025: 1500 * M },
  grossProfit2025: 900 * M,
  totalLiabilities2025: 1200 * M,
  freeCashFlow2025: 380 * M,
  revenueGrowth: 0.25,
  revenueCagr4y: 0.17017365966035802,
  grossMargin: 0.6,
  operatingMargin: 0.3,
  netMargin: 0.24,
  fcfMargin: 0.25333333333333335,
  roe: 0.21176470588235294,
  roa: 0.12857142857142856,
  currentRatio: 2,
  debtToEquity: 400 / 1800,
  liabilitiesToAssets: 0.4,
  epsGrowth: 0.5,
  rdIntensity: 0.1,
  q4fy2025Revenue: 430 * M,
  ttmRevenue: 1860 * M,
  ttmNetIncome: 435 * M,
  sharesOutstanding: 100_000_000,
  lastClose: 87,
  marketCap: 8_700 * M,
  pe: 20,
  ps: 4.67741935483871,
  fcfYield: 0.04367816091954023,
};

/** 401 fictional daily observations ending at 87.00; the path has a dip so drawdown is non-zero. */
export function acmePrices(): PricePoint[] {
  const out: PricePoint[] = [];
  const start = Date.parse("2025-11-01T00:00:00Z");
  for (let i = 0; i <= 400; i++) {
    const d = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    const trend = 50 + (37 * i) / 400;
    const wobble = i > 380 ? 0 : Math.sin(i / 9) * 3;
    out.push({ date: d, close: Math.round((trend + wobble) * 100) / 100 });
  }
  out[out.length - 1].close = 87;
  return out;
}

function submissions(cik: string, name: string): SubmissionsFile {
  return {
    cik,
    name,
    tickers: [],
    exchanges: ["Nasdaq"],
    sic: "7372",
    sicDescription: "Services-Prepackaged Software",
    fiscalYearEnd: "1231",
    filings: {
      recent: {
        accessionNumber: [Q.q3_26[0], "0000000001-26-000035", K26[0]],
        filingDate: [Q.q3_26[1], "2026-08-05", K26[1]],
        reportDate: ["2026-09-30", "2026-08-05", "2025-12-31"],
        form: ["10-Q", "8-K", "10-K"],
        primaryDocument: ["acme-20260930.htm", "acme-8k.htm", "acme-20251231.htm"],
        primaryDocDescription: ["10-Q", "Results of operations", "10-K"],
      },
    },
  };
}

/** A simpler made-up company for the peer table, built from a few parameters. */
interface PeerSpec {
  cik: string;
  revenue: number[]; // FY2021 to FY2025, in millions
  grossMargin: number;
  opMargin: number[]; // per year
  netMargin: number[];
  shares: number; // millions
  equityToAssets: number;
  nextRevenueGrowth: number; // FY2026 quarterly run-rate vs FY2025 quarters
}

export function peerFacts(p: PeerSpec): CompanyFactsFile {
  const years = [2021, 2022, 2023, 2024, 2025];
  const ak = (y: number) => [`${p.cik}-${String(y + 1).slice(2)}-000010`, `${y + 1}-02-20`] as const;
  const flow = (vals: number[]) => ({ units: { USD: years.map((y, i) => ann(vals[i], y, ak(y))) } });
  const instv = (vals: number[]) => ({ units: { USD: years.map((y, i) => inst(vals[i], y, ak(y))) } });
  const rev = p.revenue;
  const ni = rev.map((r, i) => r * p.netMargin[i]);
  const assets = rev.map((r) => r * 1.6);
  const equity = assets.map((a) => a * p.equityToAssets);
  // Quarters: FY2025 Q1-Q3 at 23/25/26% of the year, FY2026 Q1-Q3 grown by nextRevenueGrowth.
  const share = [0.23, 0.25, 0.26];
  const qk = (y: number, q: number) =>
    [`${p.cik}-${String(y).slice(2)}-0000${q + 2}0`, `${y}-${["04", "07", "10"][q]}-28`] as const;
  const qStarts = ["01-01", "04-01", "07-01"];
  const qEnds = ["03-31", "06-30", "09-30"];
  const qpts = (annualVal: number, y: number, g: number, margin = 1) =>
    share.map((sh, q) => qtr(annualVal * sh * g * margin, `${y}-${qStarts[q]}`, `${y}-${qEnds[q]}`, qk(y, q)));
  const nine = (annualVal: number, y: number, g: number, margin = 1) =>
    qtr(annualVal * (share[0] + share[1] + share[2]) * g * margin, `${y}-01-01`, `${y}-09-30`, qk(y, 2));
  const r25 = rev[4];
  const n25 = ni[4];
  return {
    cik: Number(p.cik),
    entityName: "",
    facts: {
      dei: {
        EntityCommonStockSharesOutstanding: {
          units: { shares: [pt(p.shares * M, "2026-10-20", "10-Q", qk(2026, 2)[1], qk(2026, 2)[0])] },
        },
      },
      "us-gaap": {
        Revenues: {
          units: {
            USD: [
              ...flow(rev).units.USD,
              ...qpts(r25, 2025, 1),
              nine(r25, 2025, 1),
              ...qpts(r25, 2026, 1 + p.nextRevenueGrowth),
              nine(r25, 2026, 1 + p.nextRevenueGrowth),
            ],
          },
        },
        CostOfRevenue: flow(rev.map((r) => r * (1 - p.grossMargin))),
        OperatingIncomeLoss: flow(rev.map((r, i) => r * p.opMargin[i])),
        NetIncomeLoss: {
          units: {
            USD: [
              ...flow(ni).units.USD,
              ...qpts(n25, 2025, 1),
              nine(n25, 2025, 1),
              ...qpts(n25, 2026, 1 + p.nextRevenueGrowth),
              nine(n25, 2026, 1 + p.nextRevenueGrowth),
            ],
          },
        },
        Assets: instv(assets),
        LiabilitiesAndStockholdersEquity: instv(assets),
        StockholdersEquity: instv(equity),
        NetCashProvidedByUsedInOperatingActivities: flow(ni.map((n, i) => n + rev[i] * 0.05)),
        PaymentsToAcquirePropertyPlantAndEquipment: flow(rev.map((r) => r * 0.06)),
      },
    },
  };
}

const PEERS: Record<string, { name: string; spec: PeerSpec; price: (i: number) => number }> = {
  BETA: {
    name: "Beta Systems Corp",
    spec: {
      cik: "0000000002",
      revenue: [700, 740, 780, 820, 860],
      grossMargin: 0.52,
      opMargin: [0.17, 0.17, 0.18, 0.18, 0.18],
      netMargin: [0.12, 0.12, 0.13, 0.13, 0.13],
      shares: 80,
      equityToAssets: 0.5,
      nextRevenueGrowth: 0.04,
    },
    price: (i) => 28 + Math.sin(i / 20) * 2 + i * 0.004,
  },
  GAMMA: {
    name: "Gamma Data Inc.",
    spec: {
      cik: "0000000003",
      revenue: [120, 200, 320, 500, 760],
      grossMargin: 0.7,
      opMargin: [-0.25, -0.2, -0.12, -0.06, -0.02],
      netMargin: [-0.28, -0.22, -0.14, -0.08, -0.04],
      shares: 300,
      equityToAssets: 0.7,
      nextRevenueGrowth: 0.38,
    },
    price: (i) => 14 + i * 0.03 + Math.sin(i / 7) * 2.5,
  },
  DELTA: {
    name: "Delta Cloud Holdings",
    spec: {
      cik: "0000000004",
      revenue: [4000, 4300, 4500, 4800, 5000],
      grossMargin: 0.65,
      opMargin: [0.33, 0.34, 0.35, 0.35, 0.35],
      netMargin: [0.25, 0.26, 0.27, 0.27, 0.27],
      shares: 900,
      equityToAssets: 0.45,
      nextRevenueGrowth: 0.05,
    },
    price: (i) => 62 + i * 0.02 + Math.sin(i / 15) * 3,
  },
};

const PEER_BY_CIK = Object.fromEntries(Object.entries(PEERS).map(([t, p]) => [p.spec.cik, { ticker: t, ...p }]));

export const fixtureSources: DataSources = {
  loadTickers: async () => [
    { cik: "0000000001", name: "Acme Analytics Inc.", ticker: "ACME", exchange: "Nasdaq" },
    ...Object.entries(PEERS).map(([t, p]) => ({
      cik: p.spec.cik,
      name: p.name,
      ticker: t,
      exchange: t === "BETA" ? "NYSE" : "Nasdaq",
    })),
  ],
  loadSubmissions: async (cik) => submissions(cik, PEER_BY_CIK[cik]?.name ?? "Acme Analytics Inc."),
  loadCompanyFacts: async (cik) => (PEER_BY_CIK[cik] ? peerFacts(PEER_BY_CIK[cik].spec) : acmeFacts()),
  loadPrices: async (t) => ({
    provider: "Fixture",
    currency: "USD",
    basis: "raw",
    asOf: "2026-12-06",
    url: "https://example.com/prices",
    points:
      t === "ACME"
        ? acmePrices()
        : acmePrices().map((p, i) => ({ ...p, close: Math.round((PEERS[t]?.price(i) ?? p.close) * 100) / 100 })),
  }),
  loadNews: async () => ({
    provider: "Fixture",
    items: [
      {
        title: "Acme Analytics raises full-year outlook after record third quarter",
        url: "https://example.com/a",
        publisher: "Example Wire",
        published: "2026-10-27T12:00:00Z",
        sentiment: "positive",
        materiality: "high",
        why: "Higher guidance points to faster growth than the market expected.",
      },
      {
        title: "Acme Analytics shares rise 4% on new cloud contract",
        url: "https://example.com/b",
        publisher: "Example Markets",
        published: "2026-11-03T15:00:00Z",
        sentiment: "positive",
        materiality: "medium",
        why: "A large new contract adds to recurring revenue.",
      },
      {
        title: "Regulator opens review of data analytics sector",
        url: "https://example.com/c",
        publisher: "Example Times",
        published: "2026-11-20T09:00:00Z",
        sentiment: "negative",
        materiality: "medium",
        why: "A sector review could add compliance costs or limit data use.",
      },
      {
        title: "Acme Analytics names new chief financial officer",
        url: "https://example.com/d",
        publisher: "Example Wire",
        published: "2026-12-01T08:30:00Z",
        sentiment: "neutral",
        materiality: "low",
        why: "Leadership change in finance; no change to guidance announced.",
      },
    ],
  }),
};

/** The fixture sources with realistic pauses, so the demo shows the agents working. */
export function demoSources(scale = 1): DataSources {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms * scale));
  return {
    loadTickers: async () => (await wait(450), fixtureSources.loadTickers()),
    loadSubmissions: async (cik) => (await wait(350), fixtureSources.loadSubmissions(cik)),
    loadCompanyFacts: async (cik) => (
      await wait(900 + Number(cik.slice(-1)) * 250),
      fixtureSources.loadCompanyFacts(cik)
    ),
    loadPrices: async (t) => (await wait(t === "ACME" ? 700 : 500), fixtureSources.loadPrices(t)),
    loadNews: async (t, n) => (await wait(1200), fixtureSources.loadNews(t, n)),
  };
}

export const DEMO_PEERS = ["BETA", "GAMMA", "DELTA"];
