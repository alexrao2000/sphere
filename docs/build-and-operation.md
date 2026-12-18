# Build and operation specification

## Repository layout

Generate these files from the contracts in this directory. Names in a row are relative to the directory shown. Split orchestration from pure domain logic so test fixtures can inject a clock, model, database and simulator delay.

| Directory | Files and responsibilities |
| --- | --- |
| Root | `README.md` explains the use cases, local startup, provider-free seeding, checks and a few example prompts. Add `Makefile`, `.env.example`, `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json` and `playwright.config.js`. |
| `shared/` | `money.ts`, `dates.ts`, `filters.ts`, `country-locations.ts`, `geography.ts`, `markets.ts` define the shared sales domain. `chart-data.ts`, `dashboard-data.ts`, `chart-note-context.ts`, `chat-conversation.ts`, `chat-files.ts`, and `chat-visual.ts` provide portable computation and validation. |
| `public/` shell | `index.html`, `app.ts`, `styles.css`, `controls.css`, `resize-edges.css`, `ui.ts`, `icon.tsx`, `icon.png`, `tooltips.ts`, `tour.ts`. |
| `public/` dashboard | `dashboard.ts`, `regions.tsx`, `globe.ts`, `earth-renderer.ts`, `atmosphere.ts`, `atmosphere.css`, `blue-marble.jpg`, `starfield.jpg`, `chart.tsx`, `chart-plots.tsx`, `chart-notes.ts`, `chart-zoom.ts`, `transaction-table.tsx`, `panel-layout.ts`, `panel-order.ts`, `item-order.ts`, `resize-edges.ts`, `searchable-select.tsx`, `select-options.ts`, `context-drag.ts`. |
| `public/` chat and forms | `chat.ts`, `chat-activity.ts`, `chat-composer.ts`, `chat-history.ts`, `chat-layout.ts`, `chat-message.tsx`, `chat-navigation.tsx`, `chat-reply-controls.tsx`, `chat-stream.ts`, `chat-transaction-preview.tsx`, `chat-visual.tsx`, `transactions.tsx`, `transaction-cards.tsx`, `transaction-metadata.ts`. |
| `server/` service and data | `index.ts`, `http.ts`, `web-files.ts`, `request-error.ts`, `database.ts`, `migrations/001-initial.sql`, `store.ts`, `import-sqlite.ts`, `seed.ts`, `simulator.ts`, `sales.ts`, `transaction-rpc.ts`, `transaction-approval.ts`, `sandbox.ts`. |
| `server/` Julie | `agent.ts`, `sales-intent.ts`, `sales-dates.ts`, `sales-analysis.ts`, `sales-assessment.ts`, `sales-explanation.ts`, `sales-observation.ts`, `query-scope.ts`, `deal-selection.ts`, `exploration.ts`, `exploration-intent.ts`, `insight-answer.ts`, `sphere-guide.ts`, `request-boundary.ts`, `file-answer.ts`, `transaction-draft.ts`, `chat-history.ts`, `chat-follow-up.ts`, `conversation-memory.ts`, `lesson-memory.ts`, `lesson-store.ts`, `model.ts`, `model-budget.ts`, `model-spend.ts`, `model-recovery.ts`. |
| `server/telemetry/` | `index.ts`, `otel.ts`, `backfill.ts`, `regression.ts`. |
| `scripts/` | `build-browser.ts`, `build-vercel.ts`, `dev.ts`, `migrate-postgres.ts`, `import-sqlite.ts`, `seed-demo.ts`, `backend-regression.ts`, `live-agent-regression.js`, `live-follow-up-regression.js`, `backfill-chat-traces.ts`. |
| `test-support/` | `database.js` for embedded PostgreSQL, `scenario.ts` for the offline demo, `composition-cases.js` for advanced checks, `follow-up-cases.js` and `follow-up-holdouts.js` for sequential cases. |
| `test/` | `salesroom.test.js`, `chart-note-context.test.js`, `composition.test.js`, `conversation-memory.test.js`, `follow-up-domain.test.js`. |
| `e2e/` | `fixture.js`, `langfuse-reporter.js`, `sphere.spec.js`, `julie-requirements.spec.js`, `agent-analysis.spec.js`, `chat-history.spec.js`, `chat-visual.spec.js`. |
| `.github/workflows/` | `checks.yml`, `ui-regression.yml`, `vercel-preview.yml`. |
| `docs/` | Keep this specification set and the [Sphere architecture diagram](sphere-architecture.svg). Link the root README to [the specification index](README.md). |

## Runtime and toolchain

Use the private ESM package `sphere` version `1.0.0`, Node.js 24 or later, npm, PostgreSQL, and a browser supporting ES2023, WebGL, EventSource, and modern CSS. TypeScript uses target ES2023, libraries ES2024/DOM/DOM.Iterable/ESNext.Disposable, module Preserve with Bundler resolution, React JSX, strict checking, explicit TypeScript extensions and no emission. Include public, shared, server and script TypeScript files. Run server TypeScript with Node's type stripping.

Use the dependency versions below and generate a lock file with npm. Install from the lock with `npm ci`.

| Group | Packages |
| --- | --- |
| Runtime | `@trpc/client` and `@trpc/server` 11.36.13, `markdown-it` ^15.0.3, `pg` 8.23.1, `react` and `react-dom` 19.3.1, `zod` 4.6.7 |
| Optional telemetry | `@opentelemetry/api` ^1.9.1, `@opentelemetry/core`, `resources` and `sdk-trace-base` ^2.12.1, `exporter-trace-otlp-http` and `otlp-transformer` ^0.223.2 under the same scope |
| Development | `@electric-sql/pglite` 0.6.3, `@playwright/test` ^1.66.0, `@types/node` 24.19.5, `@types/pg` 8.23.1, `@types/react` 19.3.3, `@types/react-dom` 19.3.0, `esbuild` 0.28.2, `typescript` 7.0.2 |

### Static inputs

| Output | Regeneration input | SHA-256 of original |
| --- | --- | --- |
| `public/icon.png` | Use the exact 32 × 32 RGBA PNG below. | `c33cabbf9f6ef2fbb62c15457a51ddad630c4555f99cc3c2844ffa079ec5f5ae` |
| `public/blue-marble.jpg` | 4096 × 2048 equirectangular full-Earth color satellite texture, north up, with clearly readable continents and deep-blue water. Use a 2:1 longitude/latitude map without baked-in perspective or a dark hemisphere. Keep marker projection and texture seam aligned. | `ad9e2d7173d3a1d29f272c1d83f12d2a3bfa8b43dbd98c149fe31299c3f8e93e` |
| `public/starfield.jpg` | 1536 × 1024 navy and periwinkle starfield with scattered small stars and broad subdued clouding. Use as viewport cover behind the Earth. | `ffe00fb6a470d8dabf3b7f43a44c1922ee501d0eb12077a2b9e0013e6d438204` |

For exact Earth, starfield and geography inputs, a checkout containing source revision `8e1fecd323993f222dcf8edda5656c9f260afb21` can extract the corresponding `public/` assets and `shared/country-locations.ts` and `shared/geography.ts` with `git show <revision>:<path>`. For standalone functional generation, use the asset briefs and the [country data contract](data-and-http.md#sales-and-geography). Use the icon in the page header and as the tab icon.

```text
iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABBklEQVR4nGNgQAOSah4JQLweiN8D8X8q4fdQMxPQ7UO22ACIz1PRUlwYZIcBNsup6WNiQsQA2QH08DlGSCDHOb0th+EEBmjiGCgHrGegc9xjpAUGUjR0zN71/9TD/yTh6JxevGYS7QBaWE60A2hlOVEOoKXlBB2AzfL9V7+QZAHZDsBm+cp9d/9beWZRNSfgdAC65SAHqRgFU9VykhxAKM5DCnb9L5/zHyumqQMIWU5TBxBjOc0cQKzlZDuAXIzNUXRzAK4QoYsDcFluE0SlyogWlhPtAGITG6mWE+UAWlpO0AG0thzmAKxNMnpYLgltkg14o3Rgm+UD3jEZFF2zAe+cDmT3HABcTGJsUUhX7gAAAABJRU5ErkJggg==
```

## Commands and configuration

| npm command | Behavior |
| --- | --- |
| `build` | Bundle `public/app.ts` as minified ESM in `.build/app.js` with esbuild, targeting ES2023 and setting browser NODE_ENV to production. Keep other public files static. |
| `dev` | Load optional `.env`, start Node watch mode and an esbuild watch with inline source maps and the development React build, then boot the Node server. Dispose watchers on failure and exit. |
| `start` | Prestart runs build. Start `server/index.ts` with optional `.env`. Stop on SIGINT or SIGTERM, stopping simulation, closing SSE clients, the HTTP server and the database, then flushing tracing. |
| `db:migrate` | Apply the PostgreSQL schema to `DATABASE_URL`. |
| `db:seed-demo` | Run the fixed synthetic scenario through the shared seed path with the current time and source `demo-fixture`. |
| `db:import-sqlite -- <path>` | Apply schema and import a legacy SQLite database into an empty destination. |
| `typecheck`, `test`, `eval` | Run tsc without emission, build via pretest and run Node tests, or select Node agent evaluation by name. |
| `test:ui`, `eval:browser` | Run Playwright cases tagged `@ui-regression`, or run the full browser suite with optional `.env`. |
| `eval:live`, `eval:followups`, `eval:langfuse` | Run one-shot live-provider checks, multi-turn live-provider checks, or the local backend suite with Langfuse reporting. Require configured credentials for the respective live/export workflows. |
| `eval:baseline` | Compare Julie with native model tool calling on the same synthetic cases. Accepts an optional case-name pattern. |
| `traces:backfill -- <path>` | Replay eligible chat spans from a metadata JSONL trace file to a configured Langfuse project, skipping existing observations. |
| `build:vercel` | Produce a static Build Output API v3 tree with a same-origin API proxy. |

Default `SPHERE_HOST=127.0.0.1` and `PORT=4310`. `DATABASE_URL` is required. In the example use `postgresql://localhost:5432/sphere` and leave API secrets blank. For the default local database, run `createdb sphere` once, then `make setup` and `make dev`. Set `DATABASE_URL` in `.env` before setup if you use another database. Run `make help` for build, database, and evaluation targets. The npm scripts remain available for passing arguments directly. The root README should link the local overview and direct transaction form. Ignore actual env files, `.data/`, traces, `.build/`, `.vercel/`, `node_modules/`, `.DS_Store`, `test-results/`, and `playwright-report/`.

## Provider contract and budgets

Implement a structured model interface taking schema name, strict JSON schema, instructions, input, deadline, and token limit. Schemas cover `sales_scenario`, `request_route`, `sales_filters`, `sales_action`, `sales_answer`, `conversation_reply`, `conversation_title`, and `file_answer`. Reject malformed or incomplete responses before applying semantics. Support injection of a fixture model at the same interface.

- Default `OPENAI_MODEL=gpt-4o-mini` and `OPENAI_BASE_URL=https://api.openai.com/v1`. Use Chat Completions with strict JSON schema, `store:false`, and optional `OPENAI_API_KEY`. A configured compatible base URL can supply a local model. Only accept complete structured results. Titles use the lightweight configured provider path, a four-second timeout, 36 output tokens, and a 42-character bound.
- `OPENAI_MODEL=auto` uses Responses. Start with `gpt-6-luna`, use low effort by default or medium for recovery, complex comparisons and long prompts. Fall back once to `gpt-5.4-mini` at low effort only on an output-token limit. Share the deadline across attempts. Use at least 1,500 output tokens for low effort and 2,400 for medium.
- `MODEL_PROVIDER=claude-cli` invokes the signed-in local CLI with a strict schema and timeout, no tools, shortcuts, saved session, or MCP integrations. Use one turn for chat, and Haiku with low effort for routing, exploration and titles.
- Limit chat call starts to 30 per rolling minute, three in flight, and at most 1,800 requested chat output tokens before provider-specific adjustments. Default deadline is 12 seconds and 20 seconds for an exploration planning request, respecting a lower requested timeout. Scope the limiter to the server process.
- Atomically reserve estimated spend in PostgreSQL before each provider request and settle from returned usage when available. Count reservations in the rolling 24-hour total across browsers and restarts. Default cap is 25 estimated USD with `SPHERE_MODEL_SPEND_LIMIT_USD` override. Retries and fallback calls independently reserve. If a paid request's outcome is uncertain, keep the reservation.

## Telemetry

Default to metadata-only local OTLP JSONL at `.data/salesroom.sqlite.traces.jsonl`, or `SPHERE_TRACE_FILE`. The legacy `DATABASE_PATH` can affect the default trace filename. Support OTLP/HTTP forwarding via `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` or a base `OTEL_EXPORTER_OTLP_ENDPOINT` with the traces suffix, `OTEL_SERVICE_NAME` defaulting to `salesroom`, and `OTEL_SDK_DISABLED=true`. If optional telemetry modules are unavailable, run without tracing.

Allowlisted spans cover seed, chat, agent memory/interpretation/validation/tool/recovery/query, transaction and approval, and model generation. Fields include enum-like outcomes, route labels, durations, counts, hashed correlation, and usage. Exclude prompt and answer text, customer and rep identities, file contents, provider credentials, and raw database records. Export failures leave the request usable. `SPHERE_DEBUG_TRACE_IDS=1` exposes trace IDs in development replies and history. Production always hides them.

Enable Langfuse forwarding with both `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` and optional `LANGFUSE_BASE_URL` (or `LANGFUSE_HOST`). Publish regression verdicts with per-case pass/fail and elapsed time to a separate experiment and trace per case. Browser and live-agent verdict exports require `SPHERE_REPORT_TO_LANGFUSE=1`. The live follow-up suite reports locally.

## CI and preview

- `checks.yml` runs on pull requests and pushes to main. Use Ubuntu, read-only checkout permissions, Node 24 with npm cache, `npm ci`, `npm run typecheck`, and `npm test`.
- `ui-regression.yml` is manual. Install Chromium with system dependencies and run `npm run test:ui` in a ten-minute job. Playwright uses one worker and a disposable fixture server.
- `vercel-preview.yml` is manual and serialized. Build with an explicit origin-only HTTPS `SPHERE_API_ORIGIN`, validate the backend snapshot has a transactions array, deploy the prebuilt output with credentials from the preview environment, validate the HTTPS preview URL and add it to the job summary. Use the Vercel CLI pinned at 50.32.5. This workflow targets a preview environment with a separately running Node service and its own PostgreSQL database.
- The preview builder emits `.vercel/output/config.json` version 3 and `static/` with the shell and the static allowlist from `server/web-files.ts`. Route `/api/*` to the configured backend, apply static security headers, rewrite the three page paths to the shell for GET/HEAD, then serve static files. The normal Node entry serves both browser and API directly.


## Direct Model Baseline

Run `npm run eval:baseline` with the OpenAI settings used for live evaluations. Filter by case name or group with `npm run eval:baseline -- 'memory|cross-chat'`. Set `SPHERE_BASELINE_EFFORT=low` or `high` to compare the same tasks at a different effort. Set `SPHERE_BASELINE_PARALLEL=1` for serial case timing, or use the default of two cases at a time. The two arms of each case run together. Use `npm run eval:baseline -- --julie-only` for a full Julie regression run without the direct-model arm.

Run `npm run eval:memory` to check the separate multi-conversation memory workflows, or append a case-name filter to run a subset. These cases include a scoped lesson index with unrelated distractor topics.

Both arms request Luna with the same effort and output allowance. Every case gets fresh in-memory databases seeded with identical sales for both arms. Both windows of a rolling sales comparison contain deals. The runner shares a bounded provider budget across the cases. The direct arm can make up to ten model calls per turn. The comparison uses synthetic data and sends no traces to the app's telemetry destination.

Julie uses the chat API with real saved threads and browser cookies. The direct arm chooses native function calls and uses the same sales calculations, draft validation, transaction store, and scoped history reader. Its write tool requires an exact review and a later explicit confirmation. Its alias tool validates the user's correction against the catalog and saves it only for that browser. A new chat starts a fresh model conversation in either arm.

The paired suite includes all prompts from `eval:live` and all cases from `eval:followups`, plus the additional baseline cases, including scoped memory and cross-chat retrieval. The seven composition prompts are shared between the live and paired runners. Some cases use a common rubric for reply content, calculations, or verified state because the portable comparison does not require Julie’s specific routes, timing, or response fields. Run the original live suites to check those application contracts and `npm test` and `npm run eval:browser` for deterministic and browser regressions.

Each JSON line reports the case's check results, turn timings, provider calls, token counts, and cost when the provider reports it. Turn timing starts after test setup and ends when the reply arrives. For Julie, the output includes the duration of each provider stage and stage-level call counts, tokens, and estimated cost. A final line reports pass counts and cases only one arm passed. Set `SPHERE_BASELINE_SHOW_REPLIES=1` to include synthetic replies for diagnosis. Repeat live comparisons before treating small differences as stable. To refresh the README, charts and case-level results, capture the entire output and pass the tested revision to the report generator. The archived Basic and Reasoning runs live in `docs/benchmark-history.json`. The generator retains these measurements and calculates latency over the intersection of successful cases across all four versions. It rejects incompatible case sets or model settings. To publish results of the separate memory workflows, add `--memory-holdouts <run.jsonl>` to a complete benchmark report. Supply `--memory-basic <run.jsonl>` and `--memory-reasoning <run.jsonl>` to include the four comparable workflows from older Julie versions. Run the same four with `npm run eval:memory -- --direct-only "memory-holdout"` and supply `--memory-direct <run.jsonl>` to include Direct Luna. The fifth workflow requires seeding the durable lesson store. Add `--julie-regression <run.jsonl>` for a separate full Julie-only regression. Use `--memory-revision` or `--julie-revision` to identify the tested source revision if it differs from the paired benchmark revision. To replace the archive measurements, also supply `--basic <Julie-only JSONL>` and `--reasoning <Julie-only JSONL>` from revisions `2479cbc` and `bc6e3d3` respectively. Use an installed Playwright browser for chart rendering (or set `SPHERE_BROWSER_CHANNEL=chrome`).

```sh
npm run eval:baseline > /tmp/sphere-benchmark.jsonl
node scripts/report-agent-baseline.js /tmp/sphere-benchmark.jsonl "$(git rev-parse HEAD)" --write
```
