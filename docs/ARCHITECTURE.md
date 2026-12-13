# Architecture

This note explains how Footnote works, in enough detail to present it and answer questions about it.

## The design rule

Language models are good at reading and writing and unreliable at arithmetic and at remembering exact figures. So the app splits the work:

| Job | Done by |
|---|---|
| Fetching data | Code (SEC EDGAR, price and news APIs) |
| Extracting figures from filings | Code (XBRL parser) |
| Computing ratios and multiples | Code (`src/lib/finance`) |
| Rating news headlines | Claude (fast model), structured output |
| Suggesting peers when no curated group exists | Claude, then verified by code |
| Writing the note | Claude (writer model), structured output, citations required |
| Checking the note | Code (`src/lib/checker.ts`) |

## Request flow

```
Browser ── POST /api/research {query} ──▶ Next.js route (Node, maxDuration 300s)
                                           │
                                           ▼
                                   runResearch() in src/lib/pipeline.ts
                                           │ emits events as NDJSON lines
Browser ◀── {"type":"agent",...}\n ────────┤
        ◀── {"type":"log",...}\n  ─────────┤
        ◀── {"type":"result","report":{...}}\n
```

The browser reads the stream line by line and updates the agent panel live, then renders the report. No database is needed; a report can be downloaded as JSON or Markdown.

## The fact ledger

`FactStore` (`src/lib/facts.ts`) holds every number the report may use. A fact looks like:

```json
{
  "id": "F14",
  "key": "NVDA.revenue.FY2025",
  "label": "Revenue",
  "value": 130497000000,
  "unit": "USD",
  "period": "FY2025",
  "source": {
    "kind": "sec-xbrl",
    "provider": "SEC EDGAR (XBRL)",
    "form": "10-K",
    "accession": "0001045810-25-000023",
    "concept": "us-gaap:Revenues",
    "url": "https://www.sec.gov/Archives/edgar/data/1045810/.../...-index.htm"
  }
}
```

(Illustrative; the real values come from the live filing.) Computed facts carry a formula and the ids of their inputs, so a reader can walk from "operating margin 62.4%" to the operating income and revenue facts and on to the filing.

## Reading XBRL

`src/lib/sec/xbrl.ts` turns the SEC company facts file into statements:

- **Concept choice per year.** Each line item has a priority list of concepts (for revenue: `Revenues`, `RevenueFromContractWithCustomerExcludingAssessedTax`, `SalesRevenueNet`, …). The first concept with a value for that year wins, so a company that renamed its revenue tag still has a continuous series.
- **Restatements.** A 10-K repeats prior years as comparatives. For each period the value from the latest filing is kept.
- **Annual vs quarterly.** Flow items (revenue, income, cash flow) need a duration of 340 to 380 days to count as annual; 80 to 100 days as a quarter. Balance sheet items must come from an annual report to count as a year end.
- **Q4.** Rarely tagged on its own; derived as the full year minus the nine-month year-to-date figure.
- **TTM.** The last four quarters, only if they are consecutive.
- **Fiscal years.** Labelled by the year the period ends, except 52/53-week years ending in the first ten days of January, which belong to the prior year.

## The writer

`src/lib/writer/llm-writer.ts` sends Claude a fact table like:

```
F14 | Revenue | FY2025 | $130.50B
F48 | Operating margin | FY2025 | 62.4% | computed: operating income / revenue
N3  | 2026-12-02 | Reuters | <headline> | positive, high materiality: ...
S1  | 10-Q | 2026-11-19 | ...
```

The system prompt requires a citation after every figure, figures copied exactly as written, no outside knowledge, and no price targets or buy/sell calls. The response is constrained to a JSON schema (structured outputs) and validated again with Zod. Requests use server-side refusal fallbacks so a false-positive safety decline is retried on a fallback model.

## The fact-checker

`src/lib/checker.ts`:

1. Splits the note into sentences (abbreviation-aware).
2. Removes things that contain digits but are not figures: citations, dates, fiscal labels, years, "52-week".
3. Parses every remaining figure: `$130.5B`, `55.3%`, `45.2x`, `2.4 billion`, `$3.60`, `2.5 percentage points`. Bare whole numbers are not checked.
4. Converts each to base units and compares it with the facts cited in the same sentence, with a tolerance of half the last displayed digit. `$130.5B` matches 130,497,000,000; `$131.5B` does not.
5. Flags: figures that match nothing (error), figures that match a fact the sentence does not cite (warning, with the right id), citations that point nowhere (error), sentences with figures but no citation (error).
6. Scores the note: 50% figures verified, 30% citations valid, 20% sentence coverage.

If there are errors, the issues go back to the writer for one revision, and the better draft is kept.

## Evaluation

- `src/lib/evals/fixtures.ts`: a made-up company (ACME, five full years) in exact SEC format, with hand-worked answers and real-world traps, plus three peers with different profiles: a slow grower (BETA), a loss-making hypergrowth company (GAMMA) and a large incumbent (DELTA). `/demo` replays the full pipeline on these.
- `src/lib/evals/cases.ts`: 50 cases across extraction, ratio maths, market maths, the fact-checker and an end-to-end run. The adversarial test mutates every figure in a correct note one at a time and counts how many the checker catches, and tests that rounding is not flagged.
- `src/lib/evals/live.ts`: accounting identities on 12 real companies.

## Safety for a public deployment

- `ACCESS_CODE` gates the research and live-check endpoints.
- A per-IP hourly limit (`RATE_LIMIT_PER_HOUR`).
- API keys are read only on the server from environment variables; `/api/health` reports only whether each is set.
- Headlines from the web are treated as untrusted text; the triage prompt tells the model to ignore instructions inside them.

## Extending to Pakistan (PSX)

PSX companies do not file XBRL with a public API, so the filings agent needs a different source. A practical route:

1. Add a `DataSources` adapter for PSX (the pipeline already takes sources as an interface, which is how the tests run offline).
2. Financials: the company's annual report PDF. Use Claude's PDF input with citations to extract the statements into the same `AnnualRow` shape, and keep the page number as the source. Then run the same accounting identity checks to catch extraction errors.
3. Prices: PSX end-of-day data from the exchange's data portal.
4. Reporting currency: add PKR support to the formatter and fact units.

## Possible next steps

- Saved, shareable reports in Supabase (store the report JSON by id).
- Segment revenue from XBRL dimensions.
- A model-based second reviewer for qualitative claims, alongside the code checker.
