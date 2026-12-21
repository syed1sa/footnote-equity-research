# How Footnote builds a report

```mermaid
flowchart LR
  A[Exact issuer or demo] --> B[Statements]
  A --> C[Quote history]
  A --> D[Headlines]
  B --> E[Evidence ledger]
  C --> E
  E --> F[Financial and comparison checks]
  F --> G[Eligible observations]
  G --> H[Optional ordering]
  H --> I[Render and reconcile claims]
  I --> J[Tables and eligible summary]
  D --> K[Separate context]
  K --> J
```

## Publication and files

The [pipeline](../src/lib/pipeline.ts) checks ticker and issuer identifiers. Live runs read SEC Company Facts and related document metadata. The demo runs with local fixtures, no model and no external filing links. Live inputs can be incomplete even when a filing contains the original disclosure.

A [fact](../src/lib/facts.ts) has a stable report-local ID and a unique semantic key. Source amounts carry dates, concepts and accessions when available. A derived fact has a formula and input IDs. The pipeline skips calculations without complete operands and refuses conflicting keys. Numeric zero remains a valid observation.

The model can reorder a closed set of observations. It cannot create a paragraph, title, number or citation. A [renderer](../src/lib/writer/claims.ts) binds issuer, metric, period, signed value, unit and source ID. A second review checks the headline, summary, section titles and paragraphs. Two invalid plans fall back to the deterministic summary with a warning. Unsupported narrative is withheld. Secondary news interpretations are separate from financial claims. Local matches, reference counts and unresolved issues describe the document's internal consistency.

JSON v2 records the generator, run, origin, generated time, evidence and editable scenario. [Import](../src/lib/import.ts) validates bounded data, units, dependencies, row links, valuation inputs and narrative locally. The file picker accepts at most 5 MiB. Legacy files lose unsupported valuation and narrative, and their source remains unknown. Files can be edited, including the underlying ledger and claimed origin. Reconciliation cannot establish external authenticity. Markdown includes recursively linked inputs and CSV contains the ledger. Print expands the narrative. Use JSON for a complete replay.

## Accounting and market scope

- **Periods.** Annual flows require 340–380 days between start and end, excluding transition forms. Use issuer labels from the contemporaneous annual filing, with a date estimate when no match is available. Only consecutive years support year-on-year changes or opening balances for returns and accruals. A full fiscal year less matching nine months can supply a missing fourth quarter. A trailing year requires four consecutive quarters ending after the latest annual period.
- **Selection.** Compare filing dates within compatible definitions and periods. Keep the selected basis and competing values when available. Conflicting definitions or currencies block affected calculations. When the current reporting basis cannot support USD analysis, the reference view keeps available native amounts as text without currency conversion.
- **Quotes.** Show an indicative time-stamped session price separately from the latest completed session. Distinguish the USD closing price from the provider-adjusted history. Unconfirmed currency or basis cannot produce a multiple. The dated quote must be no more than seven days old. A year of statistics needs at least 200 unique daily observations spanning at least 358 days in the preceding 365 days, with no gap longer than ten days. Raw returns exclude dividends and are withheld around detected splits or large discontinuities. Saved series support replay of return, sample volatility of log returns scaled by √252 and drawdown.
- **Security eligibility.** Require a supported US exchange, a recent unambiguous cover-page count within 150 days, compatible filing dates and no subsequent split signal. Use [additional filing evidence](../src/lib/sec/supplement.ts) for aligned Alphabet and Meta counts and the Class B equivalents in Berkshire’s [10-Q](https://www.sec.gov/Archives/edgar/data/1067983/000119312526452412/brka-20260930.htm). The [ExxonMobil reorganization](https://www.sec.gov/Archives/edgar/data/34088/000119312526291986/d70995d8k.htm) has a dated predecessor link. Retain each accession’s original issuer. For XOM, KO and TGT, annual debt may include lease obligations. The source labels identify this filing convention. TGT’s annual cash line requires agreement between the short-term investment aggregate and the cash-flow statement total. A separate historical TSM [20-F](https://www.sec.gov/Archives/edgar/data/1046179/000162828026025362/tsm-20251231.htm) scenario uses one filing’s translated USD statements, interest paid under financing and year-end shares divided by five. The ADS ratio must also appear in the annual filing. That share count is ineligible for current market capitalization. TSM’s noncurrent loans and bonds are added only after reconciling the full translated subtotal. Other ambiguous securities stay restricted. These tests are conservative heuristics. Entity-wide filings alone cannot resolve every security.
- **Peers.** Exclude the subject and duplicate issuer IDs. Compare fiscal metrics for the same fiscal label with ends within 90 days. Multiples need the same trailing or annual basis, denominators ending within 90 days and quotes within seven days of the subject. Show sample counts and require at least two eligible observations. [UMC](https://www.sec.gov/Archives/edgar/data/1033767/000119312526193757/d91630d20f.htm) and Sony contribute same-currency margins only. A matching ticker or an industry label alone cannot establish comparability.

## Valuation and quality

The illustrative enterprise bridge uses market value plus noncurrent term debt, current maturities and short borrowings, less cash. All four balance inputs must refer to the same statement date. Commercial paper alone triggers a limited-coverage warning. The estimate excludes other claims, investments and non-operating adjustments. It is unsuitable for a full capital-structure reconciliation.

Operating cash flow less capital expenditure is reported separately. The firm cash flow proxy adds back cash interest paid times 0.75, assuming a 25% tax shield. It requires positive firm cash flow and EV, US GAAP operating cash flow and reported cash interest. The model discounts ten annual flows at an assumed 9% weighted average cost of capital and uses 2.5% terminal growth by default. The present value of the terminal flow is computed using the Gordon formula. Add net cash once and divide by reconciled shares. The [valuation reference](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/background/valintro.htm) explains matching cash flows to discount rates.

The reverse solution searches annual growth between −50% and +100%. Reset restores the original inputs. Changing the rates updates the implied growth target. The grid and value card use the same high-precision inputs. The central estimate is a scenario, and matching the closing price by construction supplies no investment signal.

For MSFT, KO, COST, JNJ and TGT, [specific current liability layouts](../src/lib/sec/presented-debt.ts) must reconcile to the reported total on the same date and accession before the bridge can use the disclosed debt lines. An unreconciled layout cannot turn missing debt into a zero.

[Equity scenarios](../src/lib/finance/equity.ts) are separate from enterprise value. The cash-flow scenario discounts operating cash flow after interest less capital spending per share, assuming no net new borrowing. It makes no second deduction for outstanding debt. The dividend model for JPM uses annual declared common dividends per share. Both start at a 10% assumed cost of equity and 2.5% terminal growth. The Berkshire scenario applies an editable multiple to book value per equivalent Class B share. These are sensitivity analyses. They omit future dilution and changes to capital structure. See [cash flows to equity](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/littlebook/cashflows.htm) and [valuing financial firms](https://pages.stern.nyu.edu/~adamodar/pdfiles/papers/finfirm.pdf).

The [adapted checklist](../src/lib/finance/quality.ts) uses positive net income over year-end assets, positive operating cash flow, rising return on year-end assets, cash flow above earnings, a falling ratio of noncurrent debt to year-end assets, rising current ratio, the issuance proxy, improving gross margin and improving sales over year-end assets. The issuance proxy allows up to 0.5% diluted weighted share growth. Positive reported issuance proceeds fail the check even if the share count is stable. Missing issuance disclosure is labelled. A total requires all nine results. Separately, accruals divide earnings less operating cash flow by average assets. Cash conversion requires positive net income.

[Regression fixtures](../tests/audit.test.ts) include a transcribed subset of [Apple's FY2025 filing](https://www.sec.gov/Archives/edgar/data/320193/000032019325000079/aapl-20250927.htm) and fiscal dates based on [Target's FY2024 filing](https://www.sec.gov/Archives/edgar/data/27419/000002741925000018/tgt-20250201.htm). They cover specific rows and periods. The issuer panel evaluates accounting checks separately, including a rough EPS diagnostic with a 3% tolerance. Review failures against the original filing. The bank in the panel does not require a standard sales mapping.

## Operation

Live research requires explicit configuration and a server-side session. The fixed accounting panel also permits a separate, rate-limited checks credential. It records missing tags as unavailable and identifies separate fallback checks by name. The browser receives an opaque, HTTP-only, same-site cookie with a one-hour lifetime and a secure flag in production. Signing out revokes the token. See [OWASP session management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). A shared code is intended for a small private deployment.

A research stream uses a run ID, one terminal event and cancellation on abandonment or timeout. An optional source failure can leave a usable partial report. Provider reads are coalesced. The last subscriber leaving aborts the pending request. Limits include 48 MiB of serialized local payloads, 200 entries, shared leases and compressed shared values up to 4 MB. Oversized values can require another fetch. Redis capacity and eviction policy remain deployment settings. The Postgres adapter caps cached provider payloads at 100 MB, independently of reservations and sessions. It uses conditional upserts, owner-checked release, and a private table protected by row-level security.

SEC requests take a shared slot every 140 ms. The app reserves per-host and aggregate request allowances, and reserves model input bytes plus overhead and maximum output tokens before dispatch. Most provider calls have a 12-second deadline, model calls a 30-second deadline and no automatic SDK retry. Sessions, limits and leases use Redis, the dedicated Supabase RPC, or the explicitly selected local single-process mode. Quotas expire relative to the first reservation. Model reservations include failed calls. Keep provider-side controls in place and validate the real deployment before enabling paid access.
