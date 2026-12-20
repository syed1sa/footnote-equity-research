# Footnote follow-up to the 27-item audit

This record covers local changes based on `1bba6a8`. Audit numbers follow the original report. The original screenshots and the walkthrough describe the earlier build.

## Review by task

| ID | Change | Evidence to check |
| --- | --- | --- |
| 01 | Render issuer, metric, fiscal period, signed amount, unit and source together. Reject mismatched citations. | Handwritten sign, peer, metric, period, count and unit cases in [offline evaluations](../src/lib/evals/cases.ts). Decline, discount and rounding controls in [audit tests](../tests/audit.test.ts). |
| 02 | Remove the aggregate accuracy grade. Display matched observations, resolved references, unassessed text, gaps and conflicts. | [Checker](../src/lib/checker.ts), false headings and unsupported interpretations. |
| 03 | Reject incomplete model plans. Retry once, then present a deterministic summary with a warning. Withhold inconsistent text and keep usable evidence. | Valid, duplicate and twice-invalid model responses. The file test changes the summary and saved score. |
| 04 | Version and validate saved reports. Preserve fictional, imported and unknown provenance across output formats. | JSON round-trip, Markdown, CSV, print, two earlier audit exports, invalid links, broken references and incomplete files. The two older exports were checked locally, outside the automated suite. |
| 05 | Require reported inputs for dependent metrics. A reported zero remains distinct from an unavailable component. | Separate omissions of cash, long-term debt, current maturities and short borrowing. Explicit zero-debt control. |
| 06 | Use a dated enterprise bridge, a firm cash flow proxy and a matching cost of capital. | Fictional levered and debt-free calculations plus a transcribed Apple statement subset. See [valuation assumptions](ARCHITECTURE.md#valuation-and-quality). |
| 07 | Map fiscal labels from annual filings, retain actual dates and require consecutive comparisons. | Target, January year-end, 53-week year, transition, fiscal gaps and single-balance cases. |
| 08 | Rank comparable restatements and retain selection details. Flag conflicting scopes or currencies. | Equivalent aliases, different tax bases, incompatible start dates and currency-switch cases. |
| 09 | Separate raw quotes from historical adjustments. Require date coverage and label fallback age. | Short price series, gaps, stale data, splits, price adjustments, dividends, duplicate dates and provider fallback. |
| 10 | Gate per-share measures on share class, sector, listing, currency, dates and split signals. Keep native amounts as text for unsupported currency. | Single and multiple classes, bank, ADR, stale count, quote currency, statement currency and saved references. |
| 11 | Preserve the formula and complete input IDs, including both fourth-quarter operands, four trailing quarters, market series and valuation scenarios. | Reconstruct the quarter and the annual price return. Inspect source links, duplicate-key rejection and recursive exports. |
| 12 | Describe the adapted quality screen, expose individual denominators and report unknowns. | Issuance, diluted shares, changing assets, flat leverage, missing debt and average-assets accruals. |
| 13 | Deduplicate peers by issuer, exclude the subject and align dates and bases. Only show a median with two or more eligible observations. | Repeated peer, loss maker, two profitable peers, and out-of-window quote tests. |
| 14 | Make report columns shrinkable. Give wide tables their own labelled scroll regions and keep chart width inside its grid. | [Browser suite](../e2e/report.spec.ts) at nine widths, including 320, 390 and 768 CSS pixels, with expanded evidence and a long issuer name. |
| 15 | Use the same unrounded scenario for valuation, grid, reverse solution and saved inputs. | Rate and growth sweeps, keyboard steps, boundary conditions and a reopened $87.00 demo scenario. |
| 16 | Use a named modal with initial focus, focus containment, Escape, source history, record copying and return focus. | Keyboard navigation through operating margin and revenue, back to the formula and then to the original button. |
| 17 | Cancel stale searches and require a current match. Show issuer, exchange and CIK in the combobox. | Out-of-order responses, Enter during a new query, keyboard, pointer and touch selection. |
| 18 | Prioritize changes, exceptions, section navigation, searchable evidence, statement margins and per-measure derivation labels. Move logs below the report. | Search revenue and open its inputs. Observed revenue and derived income share a quarter without sharing a derivation flag. |
| 19 | Remove automatic investment stances. Report observations, gaps and checklist outcomes. | Sparse loss-making fixture and missing inputs. |
| 20 | Restrict the writer to ordering IDs. Keep secondary headlines and missing classifications separate. | Model schema, duplicate sections or sources, absent triage, successful ordering and fallback tests. |
| 21 | Explain the distinction between structured tags, document references, news and local checks. | [Home](../src/app/page.tsx), [method](../src/app/how-it-works/page.tsx) and [test results](../src/app/evals/page.tsx). |
| 22 | Handle malformed responses, premature EOF, timeouts, cancellation, abandonment and retries with one terminal state. | Stream tests, shared fetch cancellation, browser navigation and partial source failure. |
| 23 | Coordinate request slots, cache locks, reservations and sessions. Bound local cache size and log provider timing and model usage. | [Two-process test](../tests/coordination.test.ts) uses a Redis simulator with the real Lua commands and a fake SEC transport. Nine distinct calls, one shared large filing and a shared budget. Hosted validation remains open. |
| 24 | Default to demo mode. Gate live routes with expiring server sessions. Add sign-in recovery and revocation. | Missing configuration, coordinator outage, wrong code, successful login from Tests, cookie flags and access after sign-out. |
| 25 | Track every requested issuer and separate inapplicable checks, missing coverage and failures. Check independently tagged components. | Broken liabilities, absent assets, failed provider and missing ticker fixtures. Real panel requires a configured SEC identity. |
| 26 | Separate keyless pull-request checks from scheduled SEC checks. Make snapshot updates explicit. | [Offline workflow](../.github/workflows/checks.yml), [live workflow](../.github/workflows/live.yml), locked install and missing-identity command. |
| 27 | Defer charting and report code. Extract ledger, tables, valuation, drawer and stream logic. Remove the unused dependency and obsolete setup material. | [Benchmark](../bench/report.spec.ts) plus the build output below. |

## Local verification

A clean locked installation and the working copy passed TypeScript, ESLint, 163 Vitest tests and the 62-case offline evaluation. The evaluation cases also run under Vitest, so the totals overlap. The snapshot stayed unchanged. The evaluation detected 28 of 28 planted numeric errors with no false alarms across five rounding controls. The production build passed and all seven browser tests passed in headless Edge on Windows. The configuration check confirmed that a default installation exposes the demo and refuses live requests.

Local checks used Node.js 26.15.0. The workflow targets Node.js 24. The install warned that ESLint 9 is deprecated. Playwright also emitted a Node loader deprecation warning. Neither prevented the checks from running. The workflow files were parsed locally. GitHub-hosted Linux execution has yet to be tested.

The browser benchmark alternated three fresh browser contexts per production build at 390 × 844 CSS pixels, with 4× CPU throttling, 80 ms emulated latency, 200,000 bytes/s down and 95,000 bytes/s up. Time starts at navigation and ends after the report heading and article heading are visible and two animation frames have elapsed.

| Measurement | Audited build | Revised build |
| --- | ---: | ---: |
| Demo and research first-load JavaScript | 258 kB | 107 kB |
| Saved report first-load JavaScript | 257 kB | 105 kB |
| Home first-load JavaScript | 108 kB | 109 kB |
| Three demo runs in milliseconds | 10,908 · 10,884 · 10,673 | 3,973 · 4,001 · 4,024 |
| Median time to report | 10.88 s | 4.00 s |
| Document width on the 390 px profile | 654 px | 390 px |

The figures above are from the final build. An earlier development pass measured 11.07 s and 3.78 s respectively. This measures the demo with reduced synthetic waits and deferred charting. It does not predict live latency. The 320 px layout test covers the reflow width associated with a 1280 px viewport at 400% zoom. Hardware devices and native browser zoom were not separately tested.

## Before a hosted release

- Run `npm run eval:live` with a real contact identity and inspect failed or untested items against original filings. Without an identity, the CLI was verified to exit with status 1 before dispatch.
- Check shared limit enforcement, cache capacity, session revocation and proxy configuration across two actual hosted instances. The test processes used a local Redis simulator. They did not contact a cloud database.
- Confirm data-provider terms and quotas, test the chosen market feed's quote metadata and, if enabled, test the actual model and provider-side spending controls. No paid requests or live market tests were made. The offline suite cannot establish financial accuracy.
- Run the workflows on GitHub after review. No workflow, secret or deployment was changed remotely.
