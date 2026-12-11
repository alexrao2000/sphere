# Salesroom

A live sales dashboard with an assistant that filters transactions, remembers corrections, and surfaces changes in deal size. The globe and regional metrics rail let you browse sales by territory. The chat opens as a movable, resizable panel and can dock beside the chart or expand to the **Chat** tab. **New transaction** opens a form in the conversation. You can also ask the assistant to open it.

## Run locally

Use Node.js 24 or later. On an empty database, configure a model before starting the app.

```sh
npm ci
cp .env.example .env
# Set OPENAI_API_KEY in .env.
npm run dev
```

Open [the dashboard](http://127.0.0.1:4310). The default database is `.data/salesroom.sqlite`. If you already have an authenticated Claude Code CLI, you can start with `MODEL_PROVIDER=claude-cli npm run dev`. For a compatible Chat Completions endpoint, set `OPENAI_BASE_URL` and `OPENAI_MODEL` as needed. The endpoint needs to support strict JSON Schema responses. [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

Run `npm test` for the full suite and `npm run eval` for the named assistant scenarios. The [demo runbook](RUNBOOK.md) includes the browser flows and expected results.

## Technical approach

**First-run data.** An empty database makes one structured model request for a fictional sales scenario. It describes territory rosters, currencies, typical deal sizes, weekly volume, expansion rates, and customers by tier. The server validates that scenario before generating transactions. A seeded random sequence makes the same scenario and starting time reproducible. Enterprise customers buy larger deals on average, returning customers can expand, and reps usually work in their home region. The server commits the data and the seed marker together. A failed call or invalid scenario leaves the database eligible for seeding on the next start. Later starts preserve transactions and preferences and can run without a model key. For ordinary production seeding, I would use deterministic fixtures alone.

**Transactions and live updates.** A single Node process serves the browser and API. SQLite stores sales, insights, and assistant preferences. The browser supplies a transaction ID so a retry of the same entry is safe. After the sale and any insight commit together, the API pushes transaction rows and fresh analytics over Server-Sent Events. Every connection starts with a current snapshot, so a reconnect catches up. The dashboard reapplies the table filters after each update. **Simulate sales** writes a sample every 5–15 seconds through the same transaction service, using the saved sales mix and occasional West USD outliers. It pauses on demand and starts paused after a server restart.

**Dashboard context.** The metrics rail and interactive globe share a selected region with the chart. Chart format, metric, grouping, and date controls work independently. A point, metric, or customer can draft a question in the assistant. Drag a control such as **Simulate sales** to ask what it does. Built-in help answers come from application code. The first-run tour follows the relevant controls. **Background effects** hides the optional Earth artwork and decorative styling and keeps the regional navigation buttons available. The globe texture uses NASA's Blue Marble mosaic. [NASA Scientific Visualization Studio](https://science.nasa.gov/svs/blue-marble-a-seamless-image-mosaic-of-the-earth-wms/)

**Assistance and confidence.** Explicit catalog matches, unique short names, and learned aliases produce high-confidence interpretations. Multiple plausible names or an unresolved field trigger a clarification. A configured model can propose filters for less direct wording. The server validates those proposals against known values and asks before applying them. The model can also select the form-opening action. The toolbar opens the same form locally. The user submits every write through the validated transaction endpoint. The assistant reports revenue, transaction count, average deal size, largest deal, active reps, and repeat customers from filtered data.

**Shared filters.** The dashboard table and the assistant's reports use the same transaction predicate. Manual filters could produce the same filter object. Model providers plug into the model adapter. Filter validation and transaction rules live in application code. [Transaction predicate](shared/filters.js) · [Model adapter](server/model.js)

**Correction.** SQLite stores each alias by browser ID and field. An explicit full name takes precedence. A correction updates the relevant alias and preserves the other filters in the preceding query. The browser presents the confidence and interpretation before changing the table. Replies stream into their existing message with a short pause for fast responses and temporary Markdown closing delimiters while the text fills in. Reduced motion skips the animation.

**Drift.** Average deal size by region and currency is easy to connect to an individual sale. The server compares the latest 15 matching deals before and after the insertion. With at least 10 prior deals, a movement of 15% or more posts an insight with both averages and the triggering sale. A fixed-length window stays responsive as history grows. The 15% threshold and sample minimum are heuristics that focus the demo on substantial changes and give sparse cohorts time to establish a baseline.

**Optional tracing.** The application calls a small `run` and `shutdown` interface. With no destination configured, both methods work without any tracing packages. Set `OTEL_EXPORTER_OTLP_ENDPOINT` to an OTLP/HTTP collector base URL, or use `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` for a full URL. Set both Langfuse project keys to export seed, chat, and model spans to Langfuse. Use `LANGFUSE_BASE_URL` for the proper region or a self-hosted instance. Traces contain metadata such as duration, outcome, model, and token counts. Unset the keys and endpoints, set `OTEL_SDK_DISABLED=true`, or install with `npm ci --omit=optional` to run without tracing. The adapters were verified against local receiving servers.

## A mistake caught during development

“Show West transactions by Priya” originally returned a high-confidence West-only filter when Priya was absent from the roster. The parser recognized a region and dropped the unknown rep. It now checks for unbound words after field cues such as “by” and routes that interpretation to clarification. A regression test covers the request.

## Assumptions and trade-offs

- The app runs locally as one shared workspace. The browser ID scopes corrections. The app has no account authentication. Chat history and unfinished forms stay in the tab session.
- Transactions are stored in UTC and displayed in the browser’s timezone. Calendar-date filters use UTC. The table keeps original currencies. The dashboard uses fixed demo USD equivalents of 1.00 for USD, 1.08 for EUR, 1.27 for GBP, and 0.74 for CAD per source unit. Amount filters without an explicit currency compare original amounts. The globe uses approximate viewing angles for fictional sales territories.
- Full snapshots keep reconnect and ordering simple at demo scale. A larger system would need pagination and incremental updates.
- Chat filters combine with AND. They support catalog values, amount bounds, common relative dates, and ISO dates. Free-form model interpretation requires a configured provider and sends the query and relevant catalog values to that provider.

## Review focus

1. Ask for John’s West deals, choose John Doe, and correct it to John Smith. Repeat the original query after a reload.
2. Open **New transaction** and check that the form appears inside the assistant. In a second tab, save a 500,000 USD West transaction for John Smith. Watch the first tab’s filtered table, analytics, and live insight update.
3. Ask “Average deal size in West in USD” and compare the reported amount with the filtered transactions.
4. Rotate to West and check the metrics and chart. Set a different period and chart format, then drag a chart point or simulation control into chat. Dock chat beside the chart and check that the transaction table still spans the dashboard.
