// Offline fixtures in the exact shape SEC EDGAR returns. "ACME" is a made-up
// company whose numbers were chosen so every ratio can be worked out by hand.
// The traps (a restated year, a concept switch, a quarter inside a 10-K, a
// balance sheet from a 10-Q) mirror real quirks in EDGAR data.

import type { CompanyFactsFile, SubmissionsFile, XbrlPoint } from "../sec/edgar";
import type { DataSources } from "../pipeline";
import type { PricePoint } from "../types";

const M = 1_000_000;

type P = Omit<XbrlPoint, "val"> & { val: number };
const pt = (val: number, end: string, form: string, filed: string, accn: string, start?: string, fp?: string): P => ({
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

const FY = (y: number) => [`${y}-01-01`, `${y}-12-31`] as const;
const ann = (val: number, y: number, k: readonly [string, string]) => pt(val * M, FY(y)[1], "10-K", k[1], k[0], FY(y)[0], "FY");
const inst = (val: number, y: number, k: readonly [string, string]) => pt(val * M, `${y}-12-31`, "10-K", k[1], k[0]);
const qtr = (val: number, start: string, end: string, k: readonly [string, string]) => pt(val * M, end, "10-Q", k[1], k[0], start);

export function acmeFacts(scale = 1): CompanyFactsFile {
  const s = (v: number) => v * scale;
  const usd = (points: P[]) => ({ units: { USD: points } });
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
        CostOfRevenue: usd([ann(s(500), 2024, K26), ann(s(600), 2025, K26)]),
        OperatingIncomeLoss: usd([ann(s(330), 2024, K26), ann(s(450), 2025, K26)]),
        NetIncomeLoss: usd([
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
              pt(2.4 * scale, "2024-12-31", "10-K", K26[1], K26[0], "2024-01-01", "FY"),
              pt(3.6 * scale, "2025-12-31", "10-K", K26[1], K26[0], "2025-01-01", "FY"),
            ],
          },
        },
        NetCashProvidedByUsedInOperatingActivities: usd([ann(s(500), 2025, K26)]),
        PaymentsToAcquirePropertyPlantAndEquipment: usd([ann(s(120), 2025, K26)]),
        ResearchAndDevelopmentExpense: usd([ann(s(150), 2025, K26)]),
        Assets: usd([
          inst(s(2600), 2024, K26),
          inst(s(3000), 2025, K26),
          // Trap: a balance sheet from a 10-Q must not be read as a year end.
          pt(s(3300) * M, "2026-09-30", "10-Q", Q.q3_26[1], Q.q3_26[0]),
        ]),
        LiabilitiesAndStockholdersEquity: usd([inst(s(2600), 2024, K26), inst(s(3000), 2025, K26)]),
        StockholdersEquity: usd([inst(s(1600), 2024, K26), inst(s(1800), 2025, K26)]),
        AssetsCurrent: usd([inst(s(1400), 2025, K26)]),
        LiabilitiesCurrent: usd([inst(s(700), 2025, K26)]),
        CashAndCashEquivalentsAtCarryingValue: usd([inst(s(500), 2025, K26)]),
        LongTermDebtNoncurrent: usd([inst(s(400), 2025, K26)]),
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

/** 401 trading days ending at 87.00; the path has a dip so drawdown is non-zero. */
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

export const fixtureSources: DataSources = {
  loadTickers: async () => [
    { cik: "0000000001", name: "Acme Analytics Inc.", ticker: "ACME", exchange: "Nasdaq" },
    { cik: "0000000002", name: "Beta Systems Corp", ticker: "BETA", exchange: "NYSE" },
  ],
  loadSubmissions: async (cik) => submissions(cik, cik.endsWith("1") ? "Acme Analytics Inc." : "Beta Systems Corp"),
  loadCompanyFacts: async (cik) => (cik.endsWith("1") ? acmeFacts() : acmeFacts(0.5)),
  loadPrices: async (t) => ({
    provider: "Fixture",
    url: "https://example.com/prices",
    points: t === "ACME" ? acmePrices() : acmePrices().map((p) => ({ ...p, close: p.close / 2 })),
  }),
  loadNews: async () => ({
    provider: "Fixture",
    items: [
      { title: "Acme Analytics raises full-year outlook after record third quarter", url: "https://example.com/a", publisher: "Example Wire", published: "2026-10-27T12:00:00Z" },
      { title: "Acme Analytics shares rise 4% on new cloud contract", url: "https://example.com/b", publisher: "Example Markets", published: "2026-11-03T15:00:00Z" },
      { title: "Regulator opens review of data analytics sector", url: "https://example.com/c", publisher: "Example Times", published: "2026-11-20T09:00:00Z" },
    ],
  }),
};
