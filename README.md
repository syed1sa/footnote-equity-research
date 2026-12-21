# Footnote

Footnote lets you trace a reported amount or calculation back to its inputs. Explore the fictional Acme Analytics report, open an exported file locally, or enable private research on SEC issuers. The app uses structured financial data and filing metadata. It does not read full filings, issue recommendations or certify accuracy.

## Run locally

Use Node.js 24 and npm in the project root.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run dev
```

Open [Footnote](http://localhost:3000) and select **Explore the demo**. Select **Operating margin** and then **Revenue** to inspect both sides of the calculation. No accounts, keys or external data are needed. The data and news examples in the demo are fictional.

## Private live access

1. Copy `.env.example` to `.env.local`. Set `FOOTNOTE_LIVE=true`, a private `ACCESS_CODE` and a descriptive `SEC_USER_AGENT` with your actual contact email. Review the [SEC developer guidance](https://www.sec.gov/about/developer-resources).
2. For one local server only, set `FOOTNOTE_SINGLE_PROCESS=true`. For multiple processes or a hosted deployment, choose either [Supabase](#shared-storage-on-supabase) or Redis. For Redis, supply a shared `REDIS_REST_URL` over HTTPS and `REDIS_REST_TOKEN`. The endpoint must accept JSON command arrays and support GET, SET with NX and expiration, DEL and Lua EVAL. Give it a dedicated, capacity-limited database. Use the same database for concurrent live checks.
3. Pin `FOOTNOTE_ORIGIN` to the public origin behind a proxy. Use HTTPS in production. Only enable `TRUST_PROXY` behind infrastructure that replaces forwarded client addresses. Otherwise clients share one quota.
4. Restart the app. Search for a ticker or issuer, enter the code when prompted and select an exact match. The one-hour server session also works on **Tests**. Use **Sign out** on shared devices.

The live report can contact SEC EDGAR, market and news services, including providers that require no key. Review usage rights, data retention and account budgets before enabling it. Missing or ambiguous quotes can leave the report without valuation. Optional data keys are listed in `.env.example`.

Headline topic filters use local keywords and do not infer sentiment. On a Vercel production deployment with OIDC and a [verified AI Gateway account](https://vercel.com/docs/ai-gateway/faq), `FOOTNOTE_FREE_AI=true` offers an opt-in checkbox. A selected run can send public company facts and headlines to Vercel AI Gateway for ordering and classification. The [model](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free) is pinned and the gateway must list both input and output at zero. A failed request falls back to the built-in analysis. The daily token allowance still applies.

An optional Anthropic credential and `ANTHROPIC_MODEL` enable ordering of cited observations, headline classification and peer suggestions. `ANTHROPIC_FAST_MODEL` defaults to the same model. Model output must support the structured schema. Only enable this if sending those inputs to that service is appropriate. The token allowance is reserved before calls. For an additional spend limit set both `MODEL_DAILY_CENTS` and a conservative upper price for **either** model and token direction in `MODEL_MAX_CENTS_PER_MILLION`. Configure provider-side hard limits separately. Local reservations are estimates.

## Shared storage on Supabase

1. Use a dedicated project and run [db/coordination.sql](db/coordination.sql) in the SQL editor. Keep `footnote_private` out of the exposed schemas. Leave the two Redis settings empty.
2. Generate a private token with `openssl rand -hex 32`. Store it as `FOOTNOTE_COORDINATOR_TOKEN` on the server. Calculate the SHA-256 of the exact token text, without any trailing newline. In the SQL editor, replace the placeholder below with the **digest only** and execute the statement. Repeating it with a new digest revokes the old token.

```sql
insert into footnote_private.access(digest)
values (decode('<64 lowercase hexadecimal digits>', 'hex'))
on conflict (singleton) do update set digest = excluded.digest;
```

3. Set the server variables `FOOTNOTE_SUPABASE_URL` to the project's HTTPS URL without a trailing slash and `FOOTNOTE_SUPABASE_KEY` to its publishable key. No service role key is needed. Deploy with the same variables on every worker running live requests.
4. Check sign-in, search, a live report, and sign-out. The shared store holds hashed session identifiers, quotas, cache locks and temporary provider responses. Expired entries are ignored on read and cleared in batches on writes. If the database is paused or unavailable, live requests stop.

## Test and build

```sh
npm run check
npm run build
npx playwright install chromium
npm run test:browser
```

`npm run check` runs TypeScript, ESLint, Vitest and read-only evaluations. The browser tests start isolated production servers on loopback ports 3377 and 3379 with test-only access settings. They use installed Edge on Windows when available, otherwise Playwright Chromium. The offline workflow runs these checks on pull requests and pushes to main. Use `npm start` after a build to serve locally.

| Command | Scope |
| --- | --- |
| `npm run eval` | Read-only evaluation with offline data and deliberately changed claims |
| `npm run eval:update` | Explicitly refresh the [snapshot](src/data/eval-results.json) used by the Tests page |
| `npm run eval:live` | Contact SEC with the configured identity. Save `live-results.json` locally and exit with failure on incomplete coverage or failed checks |
| `npm run benchmark` | Compare two production demo builds on ports 3377 and 3378. Set `FOOTNOTE_BASELINE` to a trusted, built checkout of the prior version |

The [live workflow](.github/workflows/live.yml) runs on main by request and Tuesdays at 10:24 UTC. It calls the deployed accounting panel, so the SEC contact and shared storage credentials stay on the server. Generate a random 32-byte token encoded as 64 lowercase hex characters. Store the token in the `FOOTNOTE_CHECKS_TOKEN` Actions secret and its SHA-256 digest (hash the 64 text characters without a newline) as `FOOTNOTE_CHECKS_HASH` in production. Forks must set the endpoint in `scripts/check-deployment.mjs` to their own trusted deployment first. The workflow retains its public-data results for 30 days. It requires five distinct passing reconciliations per issuer with no failures or untested issuers. The CLI still supports direct checks with local credentials.

## Interpreting a valuation

Open **Valuation** to see the model, source amounts and editable assumptions. The enterprise model requires complete debt and cash inputs. The equity model can use cash flow after interest under a flat net borrowing assumption. The dividend, annual P/E and price-to-book models use different inputs. The P/E slider starts at the market multiple, which reproduces the observed close. This is a sensitivity test. A missing or ambiguous share count blocks aggregate market value, while a directly verified per-share amount may still support a scenario. A fiscal transition, merger or split can leave a report without a model. TSM uses the annual report’s dollar translation and five ordinary shares per ADS. [Methods and limitations](docs/ARCHITECTURE.md) explains why availability varies. An indicative session quote is separate from the completed daily close used in the model.

See the [implementation and test record](docs/AUDIT.md) for the 27 audit items, and [method and data boundaries](docs/ARCHITECTURE.md) for calculation details and limitations.
