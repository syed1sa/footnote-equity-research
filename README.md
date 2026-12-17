# Footnote: AI equity research where every figure is cited

Name a US-listed company. Eight agents read its SEC filings, prices, news and peers, compute the ratios in code, write a research note, and fact-check every figure before you see it. Each number in the note is a clickable citation that opens its source: the SEC filing, accession number and XBRL concept, or the formula and inputs it was computed from.

![pipeline](docs/pipeline.svg)

## What it does

1. **Resolver** finds the company in the SEC register (ticker or name).
2. **Filings agent** reads XBRL financial statements from 10-K, 10-Q and 20-F filings, handling restatements, renamed concepts and quarter-only disclosures.
3. **Market agent** loads two years of daily prices (Tiingo, FMP or Stooq with a key, else Yahoo Finance's public chart feed).
4. **News agent** collects 30 days of headlines; a fast Claude model rates each for relevance, sentiment and materiality.
5. **Financials agent** computes margins, growth, returns, liquidity, leverage, market cap, P/E, P/S, FCF yield, volatility and drawdown in TypeScript, plus enterprise value, EV/sales, EV/FCF, a reverse DCF (the free cash flow growth the share price implies), the Piotroski F-score and the accruals ratio. The model never does arithmetic.
6. **Peers agent** uses curated peer groups or asks the model for peers, verifies each against SEC records, and builds the same metrics for each.
7. **Writer agent** (Claude) writes the note from a numbered fact ledger and must cite an id after every figure. Output is constrained to a JSON schema.
8. **Fact-checker** (deterministic code) parses every figure in the draft, matches it to the cited fact at the precision shown, and sends errors back to the writer for one revision.

The report page shows the note with citations, KPI cards, price, annual, quarterly and margin charts, five years of statements, a peer table with peer medians, a valuation lab (an interactive DCF with growth, discount rate and terminal growth sliders and a sensitivity grid), an earnings-quality card with each Piotroski test and its sources, triaged news, the full fact ledger, and the fact-check score. It exports to Markdown (citations become footnotes), JSON, a CSV of the fact ledger, or PDF via print. A saved JSON report can be reopened at `/open` without running the agents again.

Without an Anthropic key the app still runs end to end, using a template writer that only states ledger facts.

## Run it on your laptop (Windows)

You need **Node.js 20 or newer** (22 LTS recommended, from nodejs.org) and **Git**. Check with `node -v` and `git -v` in PowerShell.

1. **Get the code.** Once it is on GitHub:
   ```powershell
   cd "$HOME\Desktop\Claude Code"
   git clone https://github.com/syed1sa/footnote-equity-research.git
   cd footnote-equity-research
   ```
   Until then, copy the `equity-analyst` folder onto the laptop and `cd` into it.
2. **Install packages** (about a minute):
   ```powershell
   npm install
   ```
3. **Add your settings.** Copy the template, then open `.env.local` in Notepad or VS Code and fill in at least `SEC_USER_AGENT`:
   ```powershell
   copy .env.example .env.local
   notepad .env.local
   ```
4. **Start it:**
   ```powershell
   npm run dev
   ```
   Open http://localhost:3000. Try http://localhost:3000/demo first: it runs the whole pipeline on built-in test companies with no internet or keys, so it works anywhere, including on a slow connection.
5. **Check everything still passes** after any change:
   ```powershell
   npm run check
   ```

On macOS or Linux the steps are the same; use `cp` instead of `copy`.

### If something goes wrong

| What you see | What to do |
|---|---|
| "data.sec.gov answered HTTP 403" | Set `SEC_USER_AGENT` to a name and real email, then restart `npm run dev`. |
| No price chart, no P/E, no valuation lab | The free price feeds did not answer. Add a free `TIINGO_API_KEY`. |
| "template writer (no AI key set)" | Add `ANTHROPIC_API_KEY` to get the AI-written note. |
| "Port 3000 is in use" | Run `npm run dev -- -p 3001` and open port 3001. |
| Changes to `.env.local` ignored | Stop the server (Ctrl+C) and start it again. |

## Environment variables

| Name | Needed? | What it is for |
|---|---|---|
| `SEC_USER_AGENT` | Yes | The SEC asks every client to identify itself with a name and email, e.g. `Footnote Research you@example.com`. Requests without it may be blocked. |
| `ANTHROPIC_API_KEY` | For AI writing | Turns on the Claude writer, news triage and peer suggestions. Get one at console.anthropic.com. |
| `ANTHROPIC_MODEL` | No | Writer model. Default `claude-opus-5-5`. |
| `ANTHROPIC_FAST_MODEL` | No | News triage and peer suggestions. Default `claude-sonnet-5-5`. |
| `TIINGO_API_KEY` | No | Daily prices from Tiingo (free tier). Recommended. |
| `FMP_API_KEY` | No | Daily prices from Financial Modeling Prep, if Tiingo is not set. |
| `STOOQ_API_KEY` | No | Stooq now asks for a key for downloads. Only used if set. |
| `FINNHUB_API_KEY` | No | Company news from Finnhub (free tier). Without it, Google News RSS is used. |
| `ACCESS_CODE` | Recommended when public | Visitors must enter this code before running a report, so strangers cannot spend your API credits. |
| `RATE_LIMIT_PER_HOUR` | No | Reports per IP address per hour. Default 20. |

`/api/health` shows which of these are configured (true or false, never the values).

## Tests and accuracy

```bash
npm run check     # type check, all tests and the offline evaluation suite
npm test          # 84 unit and evaluation tests (offline)
npm run eval      # offline evaluation suite; writes src/data/eval-results.json for the /evals page
npm run eval:live # accounting identity checks on 12 real companies; needs internet and SEC_USER_AGENT
```

The offline suite uses a made-up company ("ACME") stored in the exact SEC XBRL format, with numbers chosen so every ratio can be worked out by hand, plus the traps real data has: a restated year, a concept switch, a Q4 figure inside a 10-K, and a balance sheet from a 10-Q. It also plants a wrong figure in each sentence of a correct note, one at a time, and checks that the fact-checker catches it, and checks that honest rounding is not flagged.

The live checks need no hand-written answers: they test that extracted figures obey accounting identities (assets = liabilities + equity, gross profit = revenue − cost of revenue, Q1 + Q2 + Q3 = nine-month total, net income ÷ diluted shares ≈ diluted EPS). Run them from the `/evals` page too.

## Deploying to Vercel

1. Import the GitHub repository in Vercel (framework preset: Next.js).
2. Add the environment variables above. Set `ACCESS_CODE` if the URL will be shared.
3. Deploy. The demo at `/demo` needs no access code or keys, so it is safe to share. The research function streams for up to 300 seconds (`maxDuration` in `src/app/api/research/route.ts`); a report usually takes 30 to 90 seconds. On the Hobby plan this needs Fluid compute, which is on by default for new projects.

## Project layout

```
src/
  app/                    pages and API routes (research, search, evals, health)
  components/research/    live agent panel, report view, charts, source drawer
  lib/
    sec/edgar.ts          SEC EDGAR clients (tickers, submissions, company facts)
    sec/xbrl.ts           XBRL extraction: concepts, periods, restatements, quarters
    finance/math.ts       pure financial maths (growth, CAGR, returns, volatility)
    finance/statements.ts statements and ratios as cited facts
    facts.ts              the fact ledger and number formatting
    pipeline.ts           the agent orchestration
    writer/               prompt, structured output schema, template writer
    checker.ts            the deterministic fact-checker
    llm.ts                the only place the model is called
    evals/                fixtures, offline cases, live identity checks
tests/                    Vitest suite
docs/ARCHITECTURE.md      design notes for explaining how it works
```

## Limits

- US dollar SEC filers only. Pakistan Stock Exchange support needs another source (see `docs/ARCHITECTURE.md`).
- The checker verifies figures and citations, not whether an interpretation is fair.
- Banks and insurers have different statement structures, so some ratios do not apply to them.
- Notes are generated automatically for information and education, not investment advice.
