# Sphere

A live sales dashboard with an assistant that filters transactions, remembers corrections, and surfaces changes in deal size. The globe and regional metrics rail let you browse sales by territory. The chat opens as a movable, resizable panel and can dock beside the chart or expand to the **Chat** tab. Choose **I’d like to log a new transaction.** from the chat suggestions or describe a sale to draft it in the conversation.

## Run locally

Use Node.js 24 or later. On an empty database, configure a model before starting the app.

```sh
npm ci
cp .env.example .env
# Set OPENAI_API_KEY in .env.
npm run dev
```

Open [the dashboard](http://127.0.0.1:4310). The default database is `.data/salesroom.sqlite`. If you already have an authenticated Claude Code CLI, you can start with `MODEL_PROVIDER=claude-cli npm run dev`. For a compatible Chat Completions endpoint, set `OPENAI_BASE_URL` and `OPENAI_MODEL` as needed. The endpoint needs to support strict JSON Schema responses. [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

Set `OPENAI_MODEL=auto` with an OpenAI API key to use Auto for requests that need a model. Auto uses GPT‑6 Luna with low effort, increases effort for longer or comparative prompts, and retries with GPT‑5.4 mini if Luna reaches its output limit. Both attempts share the request deadline. Auto uses the Responses API. [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)

Run `npm test` for the backend suite and `npm run eval` for the assistant scenarios. GitHub Actions runs the backend suite. The [demo runbook](RUNBOOK.md) covers optional browser regressions and publishing a baseline to Langfuse.

## Technical approach

**First-run data.** An empty database makes one structured model request for a fictional sales scenario. It describes territory rosters, currencies, typical deal sizes, weekly volume, expansion rates, and customers by tier. The server validates that scenario before generating transactions. A seeded random sequence makes the same scenario and starting time reproducible. Enterprise customers buy larger deals on average, returning customers can expand, and each seeded customer deal goes to a fictional rep assigned to the same country and territory. Existing databases retain their sales and corrections. The server commits the data and the seed marker together. A failed call or invalid scenario leaves the database eligible for seeding on the next start. Later starts preserve transactions and preferences and can run without a model key. For ordinary production seeding, I would use deterministic fixtures alone.

**Transactions and live updates.** A single Node process serves the browser and API. SQLite stores sales, insights, and assistant preferences. The browser supplies a transaction ID so a retry of the same entry is safe. After the sale and any insight commit together, the API pushes transaction rows and fresh analytics over Server-Sent Events. Every connection starts with a current snapshot, so a reconnect catches up. The dashboard reapplies the table filters after each update. **Simulate sales** writes a sample every 5–15 seconds through the same transaction service, using the saved sales mix and occasional West USD outliers. It pauses on demand and starts paused after a server restart.

**Dashboard context.** Swipe the metric cards or drag Earth to browse continents. Earth coasts briefly on release and resumes its ambient spin five seconds after settling. A selected country stays active while Earth moves. Choosing another continent clears the country filter. The globe shows pins for countries with recorded revenue. The U.S. pin reveals West, Central, and East directly below it. The controls follow the pin as Earth turns and hide with it. Selecting the U.S. pauses ambient spin. The three controls filter existing sales territories within the United States. Continent filters follow the recorded or assigned country and update the metrics, chart, and transaction table. The **Country** selectors cover 250 countries and territories. Older records without a country use a deterministic demo assignment based on customer, currency, and territory. Transactions saved with an empty country in the form have no country assignment and appear in the global view. **Background effects** hides Earth and the starfield, and the chart still offers region and country filters. [UN M49 geography](https://unstats.un.org/unsd/methodology/m49/overview/) · [NASA Earth Observatory](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/) · [Natural Earth country locations](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/)

Drag dashboard cards, chart points, region and country controls, transaction cells, and other dashboard controls into the assistant as labeled components. Dropdowns have a small handle beside their label so the dropdown remains easy to open. Chart and form dropdowns support keyboard navigation and search. Click a handle to attach its selected value without dragging.

To compare companies in Bar, choose **Client** under **Group by**. Scatter shows daily activity for each company by default. The dots group transactions by client and UTC date. **Find a client** highlights all of its dates. Choose **Transactions** for the x-axis to compare company totals by deal count instead. That option is available with Revenue or Average deal on the y-axis. Pie shows shares of revenue or transaction count by region, continent, country, client, or sales rep. Large breakdowns combine small slices under **Other**. Select a point or slice to see its value or open its transactions.

**Assistance and confidence.** Explicit catalog matches, unique short names, and learned aliases produce high-confidence interpretations. Multiple plausible names or an unresolved field trigger a clarification. A configured model can propose filters for less direct wording. The server validates those proposals against known values and asks before applying them. The assistant reports revenue, transaction count, average deal size, largest deal, active reps, and repeat customers from filtered data. When Julie filters the table from the popover, the dashboard identifies the change and brings the table into view if needed.

**Transaction drafts.** The toolbar and chat suggestion open the same form locally. A typed request can draft a transaction from details the user supplied, including a new customer name. The user can fill in missing fields and correct the draft. **Save transaction** submits it through the validated transaction endpoint and broadcasts the result.

**Shared filters.** The dashboard table and the assistant's reports use the same transaction predicate. Manual filters could produce the same filter object. Model providers plug into the model adapter. Filter validation and transaction rules live in application code. [Transaction predicate](shared/filters.js) · [Model adapter](server/model.js)

Ask Julie for revenue and deals together to see total revenue, the matching deal count, and up to five recent deals in the same reply. You can also ask for several metrics over one scope, such as revenue and deal count in India. The total and preview use the same filters. Each deal shows its recorded currency. **View transactions** in a reply opens the live transaction list using that reply’s filters, including from an older reply or a new tab. The popover stays open when you follow a link from it.

A follow-up such as “only those over $20k” narrows the latest resolved query in the current conversation. “What about East?” replaces the named dimension and preserves other applicable filters. A standalone request starts with its own scope. If a refinement produces a contradictory amount range, Julie asks what range to use.

**Julie.** Start a chat from the popover, split view, or Chat tab. Use History to reopen a conversation. Pending clarifications follow each conversation, while learned names are shared across conversations in the same browser. Short greetings and thanks use fixed local replies. **New transaction** adds a form to the current conversation.

**Inline attachments.** Drop a dashboard component into the composer, or use the paperclip to attach files. The chip appears in the draft where you dropped it or at the cursor and stays inline when sent. Attach up to three CSV, TSV, JSON, Markdown, or plain text files, with a limit of 12,000 characters per file and 24,000 total. Send files on their own for a local preview. For questions about attachments, the configured model receives the question and file contents and returns a read-only answer. Without a model, Julie shows an excerpt. Conversation history keeps the attachment names and answer. Unsent files and files from failed replies remain available for retry in this browser.

**Decision trace.** The **Thought for** label above a reply shows how long the server took to prepare it. Expand it to see the scope, calculations, or clarification behind the result. With tracing configured, the disclosure includes the trace ID for finding the same request in your collector or Langfuse.

**Correction.** SQLite stores each alias by browser ID and field. An explicit full name takes precedence. A correction updates the relevant alias and preserves the other filters in the preceding query. The browser presents the confidence and interpretation before changing the table. Replies stream into their existing message with a short pause for fast responses and temporary Markdown closing delimiters while the text fills in. Reduced motion skips the animation.

**Drift.** Average deal size by region and currency is easy to connect to an individual sale. The server compares the latest 15 matching deals before and after the insertion. With at least 10 prior deals, a movement of 15% or more posts an insight with both averages and the triggering sale. A fixed-length window stays responsive as history grows. The 15% threshold and sample minimum are heuristics that focus the demo on substantial changes and give sparse cohorts time to establish a baseline.

**Optional tracing.** The application calls a small `run` and `shutdown` interface. With no destination configured, both methods work without any tracing packages. Set `OTEL_EXPORTER_OTLP_ENDPOINT` to an OTLP/HTTP collector base URL, or use `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` for a full URL. Set both Langfuse project keys to export seed, chat, and model spans to Langfuse. Use `LANGFUSE_BASE_URL` for the proper region or a self-hosted instance. Traces contain metadata such as duration, outcome, model, and token counts. Unset the keys and endpoints, set `OTEL_SDK_DISABLED=true`, or install with `npm ci --omit=optional` to run without tracing. The adapters were verified against local receiving servers.

## A mistake caught during development

“Show West transactions by Priya” originally returned a high-confidence West-only filter when Priya was absent from the roster. The parser recognized a region and dropped the unknown rep. It now checks for unbound words after field cues such as “by” and routes that interpretation to clarification. A regression test covers the request.

## Assumptions and trade-offs

- The app runs locally as one shared workspace. The browser ID scopes corrections. The app has no account authentication. Chat history and unfinished forms are stored locally in the browser.
- Transactions are stored in UTC and displayed in the browser’s timezone. Calendar-date filters use UTC. The table shows amounts in their original currencies. Activity lets you display amounts in USD (default), EUR, GBP, or CAD using fixed demo rates. One unit of each currency equals 1.00, 1.08, 1.27, and 0.74 USD respectively. Amount filters without an explicit currency compare original amounts. The globe uses approximate viewing angles for fictional sales territories.
- Full snapshots keep reconnect and ordering simple at demo scale. A larger system would need pagination and incremental updates.
- Chat filters combine with AND. They support catalog values, amount bounds, common relative dates, and ISO dates. Free-form model interpretation requires a configured provider and sends the query and relevant catalog values to that provider.

## Review focus

1. Ask for John’s West deals, choose John Doe, and correct it to John Smith. Repeat the original query after a reload.
2. Open **New transaction** and check that the form appears inside the assistant. In a second tab, save a 500,000 USD West transaction for John Smith. Watch the first tab’s filtered table, analytics, and live insight update.
3. Ask “Average deal size in West in USD” and compare the reported amount with the filtered transactions.
4. Rotate to West and check the metrics and chart. Set a different period and chart format, then drag a chart point or simulation control into chat. Dock chat beside the chart and check that the transaction table still spans the dashboard.
