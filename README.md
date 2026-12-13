# Sphere

A live sales dashboard with an assistant that filters transactions, remembers corrections, and surfaces changes in deal size. The globe and regional metrics rail let you browse sales by territory. The chat opens as a movable, resizable panel and can dock beside the chart or expand to the **Chat** tab. Enter a sale through the embedded form in Julie. Open it with **New transaction** on the dashboard or **I’d like to log a new transaction.** in an empty chat. The dashboard button starts a fresh draft that appears in history when you begin filling it in.

## Run locally

Use Node.js 24 or later and a PostgreSQL database. The example URL uses a database named `sphere` on your local Postgres instance.

```sh
npm ci
cp .env.example .env
# Set DATABASE_URL and OPENAI_API_KEY in .env.
npm run db:migrate
npm run dev
```

Open [the dashboard](http://127.0.0.1:4310). On an empty database, Sphere can generate sales history with a configured model. Run `npm run db:seed-demo` for fictional sample data without a model call. If you already have an authenticated Claude Code CLI, you can start with `MODEL_PROVIDER=claude-cli npm run dev`. For a compatible Chat Completions endpoint, set `OPENAI_BASE_URL` and `OPENAI_MODEL` as needed. The endpoint needs to support strict JSON Schema responses. [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

Set `OPENAI_MODEL=auto` with an OpenAI API key to use Auto for requests that need a model. Auto uses GPT‑6 Luna with low effort, increases effort for longer or comparative prompts, and retries with GPT‑5.4 mini if Luna reaches its output limit. Both attempts share the request deadline. Auto uses the Responses API. [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)

Run `npm run typecheck` to check the TypeScript, `npm test` to build the browser bundle and run the backend suite, and `npm run eval` for the assistant scenarios. The [agent design](docs/AGENT_DESIGN.md), [behavior spec](docs/AGENT_BEHAVIOR_SPEC.md), and [eval spec](docs/AGENT_EVAL_SPEC.md) describe supported requests, grounded answers, and how to compare behavior across provider changes. The **TypeScript, Build, and Node Tests** check runs on pull requests and pushes to `main`. It checks types, builds the browser bundle, and runs the Node unit and backend tests. The [demo runbook](RUNBOOK.md) covers the manual UI regression suite, the Vercel review pipeline, and publishing a baseline to Langfuse.

The local demo pauses new model calls after an estimated $25 of model spend in a rolling 24 hours. Set `SPHERE_MODEL_SPEND_LIMIT_USD` to choose a different cutoff. [Spend accounting](docs/AGENT_DESIGN.md#discovery-within-the-sales-boundary)

## Technical approach

![Sphere architecture showing the browser, Node.js server, PostgreSQL, model providers, and trace export](docs/sphere-architecture.svg)

**Application structure.** Node serves one browser bundle and the API. The application is checked with strict TypeScript across the server, browser, and shared modules. React renders the transaction table, dashboard controls and charts, and Julie’s chat messages, forms, review cards, and history. TypeScript controllers handle the globe’s WebGL rendering, streamed text, pointer gestures, and native editing. The browser build runs automatically with `npm run dev` and `npm start`.

**First-run data.** An empty database makes one structured model request for a fictional sales scenario. It describes territory rosters, currencies, typical deal sizes, weekly volume, expansion rates, and customers by tier. The server validates that scenario before generating transactions. A seeded random sequence makes the same scenario and starting time reproducible. Enterprise customers buy larger deals on average, returning customers can expand, and each seeded customer deal goes to a fictional rep assigned to the same country and territory. Existing databases retain their sales and corrections. The server commits the data and the seed marker together. A failed call or invalid scenario leaves the database eligible for seeding on the next start. Later starts preserve transactions and preferences and can run without a model key. For ordinary production seeding, I would use deterministic fixtures alone.

**Transactions and live updates.** A single Node process serves the browser and API. PostgreSQL stores sales, insights, and assistant preferences. The browser supplies a transaction ID so a retry of the same entry is safe. After the sale and any insight commit together, the API pushes transaction rows and fresh analytics over Server-Sent Events. Every connection starts with a current snapshot, so a reconnect catches up. The dashboard reapplies the table filters after each update. **Simulate sales** writes a sample every 5–15 seconds through the same transaction service, using the saved sales mix and occasional West USD outliers. It pauses on demand and starts paused after a server restart.

**Dashboard context.** Swipe the metric cards or drag Earth to browse continents. Earth coasts briefly on release and resumes its ambient spin five seconds after settling. A selected country stays active while Earth moves. Choosing another continent clears the country filter. The globe shows pins for countries with recorded revenue. The U.S. pin reveals West, Central, and East directly below it. The controls follow the pin as Earth turns and hide with it. Selecting the U.S. pauses ambient spin. The three controls filter existing sales territories within the United States. Continent filters follow the recorded or assigned country and update the metrics, chart, and transaction table. The **Country** selectors cover 250 countries and territories. Older records without a country use a deterministic demo assignment based on customer, currency, and territory. Transactions saved with an empty country in the form have no country assignment and appear in the global view. **Background effects** hides Earth and the starfield, and the chart still offers region and country filters. [UN M49 geography](https://unstats.un.org/unsd/methodology/m49/overview/) · [NASA Earth Observatory](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/) · [Natural Earth country locations](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/)

Drag dashboard cards, chart points, region and country controls, transaction cells, and other dashboard controls into the assistant as labeled components. Click an Activity dropdown to search. Drag its trigger or label to rearrange it or attach it to Julie. With keyboard focus on a trigger, use Alt and an arrow key to rearrange it, or Alt and Enter to attach it.

Drag either side of a panel to resize it. Edges between columns move the shared divider, and outside edges resize the whole dashboard. Drag the bottom edge of the metrics, Activity, Transactions, or docked chat to change its height. Top edges trade height with the row above, and corner drags change width and height together. Activity and docked chat share a row height. With an edge focused, use the arrow keys to resize or Enter to restore its default size. Drag a panel by its heading or the metrics caption. Hover over the dashboard to preview a new row order, or drop into Julie to attach the panel. Focus a panel heading or the metrics toolbar and use Alt+Up or Alt+Down to reorder with the keyboard. Panel order is saved in your browser. **Reset order** appears when you change the panel order. Drag individual metric tiles or region buttons to reorder them within their groups. On touch screens, drag a metric by its label. The metric order follows you across regions, and the region order also sets the swipe and arrow order. Both are saved in your browser. Click an Activity filter label or its dropdown to search and select a value. Drag an Activity label, grip, or graph type to reorder it, or drop it into Julie. Activity orders are saved in your browser separately from the active filters and graph type.

To compare companies in Bar, choose **Client** under **Group by**. Scatter shows daily activity for each company by default. The dots group transactions by client and UTC date. **Find a client** highlights all of its dates. Choose **Transactions** for the x-axis to compare company totals by deal count instead. Drag across the plot background of a time-based chart to zoom into those dates. Use **Reset chart zoom** to restore the original period. Pie shows shares of revenue or transaction count and defaults to **Client** within a selected geography. An explicit pie grouping takes precedence. Drag the pie to rotate it and drag legend rows to reorder or attach them to Julie. Large breakdowns combine small slices under **Other**.

Select a point or slice to open its transactions or add a note. An annotated mark has a note icon. Drag the mark or its pie legend row into Julie to retrieve its note, or ask Julie for notes by client, territory, or date. Notes are saved in the browser for the point, metric, date range, and geography. Julie shows matching excerpts separately from the sales answer. Clear a selection with its close icon or Escape.

Click a Transactions column header to sort, then click it again to reverse the direction. The icon next to the count shows and reverses the current order. Amount sorting uses USD equivalents, and rows display their original currencies. Set **Rows per page** to 7, 25, 50, or 100 in the Transactions footer. Resizing the panel changes how many rows fit on screen. Larger pages render their rows in batches as you scroll. The dashboard already holds the transaction snapshot for live charting and filtering.

**Assistance and confidence.** Explicit catalog matches, unique short names, and learned aliases produce high-confidence interpretations. Multiple plausible names or an unresolved field trigger a clarification. A configured model can propose filters for less direct wording. The server validates those proposals against known values and asks before applying them. The assistant reports revenue, transaction count, average deal size, largest deal, active reps, and repeat customers from filtered data. When Julie filters the table from the popover, the dashboard identifies the change and brings the table into view if needed.

Julie handles greetings and introductions locally. A short follow-up can use the previous reply’s topic from the saved chat. The sales planner receives requests with a sales signal, such as a report term, a catalog match, or a reference to an earlier sales result.

**Transaction drafts.** The [Transaction Page](http://127.0.0.1:4310/transactions/new), the dashboard’s **New transaction** button, and the chat shortcut open the same form with all required fields. A typed [tRPC client](public/transactions.ts) loads its catalog. The chat endpoint, [tRPC router](server/transaction-rpc.ts), REST API, and simulator share the sale validator and write path. A typed request can draft a transaction from details the user supplied, including a new customer name. The user can fill in missing fields and correct the draft. An approved save commits the sale and broadcasts the result.

**Transaction changes.** Ask Julie to edit or delete one recorded transaction. Try “Change the amount on the latest deal for Beacon West to 850” or “Delete the latest deal for Beacon West.” Give a date or attach a specific row when several deals match. When Julie shows the action, use its approval button or reply “Yes” to the latest review. Ask “Save it for me” to bring the open draft and its Save transaction button forward. Ask “Show transaction changes” to see the browser’s change history and available Undo actions, or “Undo my last change” to review the latest available reversal in chat. Say “in the sandbox” to work on a browser-scoped copy.

**Shared filters.** The dashboard table and the assistant's reports use the same transaction predicate. Model providers plug into the model adapter. Filter validation and transaction rules live in application code. [Transaction predicate](shared/filters.ts) · [Model adapter](server/model.ts)

Ask Julie for revenue and deals together to see total revenue, the matching deal count, and up to three recent deals in the same reply. Transaction list replies also preview up to three matches. You can also ask for several metrics over one scope, such as revenue and deal count in India. The total and preview use the same filters. Each deal shows its recorded currency. **View All** opens the transaction table with the reply’s filters. When you open it from chat in the same tab, **Back to Chat** returns to that reply. The transaction link can also open in a new tab.

Ask “What trends are happening right now?” to compare the latest seven days with the preceding seven days. Julie explains what drove the change using recorded revenue, deal counts, average deal sizes, and regional contributions. The model sees these computed facts and the previous chat answer. The server links to the deals in each period. Specify a period or a scope such as East, or ask for a ranking such as “Top five customers by revenue this month.” These calculations run on recorded transactions even when a model is unavailable. With a configured model, Julie can compose new read-only analyses, such as the share of overall revenue from the three largest customers or median deal size by rep and month. The server computes the figures from sales records and bounds query size and model usage.

A follow-up such as “only those over $20k” narrows the latest resolved query in the current conversation. “What about East?” replaces the named dimension and preserves other applicable filters. A standalone request starts with its own scope. If a refinement produces a contradictory amount range, Julie asks what range to use.

**Julie.** Start a chat from the popover, split view, or Chat tab. Use History to reopen a conversation. Pending clarifications follow each conversation, while learned names are shared across conversations in the same browser. Short greetings and thanks use fixed local replies. **New transaction** adds a form to the current conversation.

**Inline attachments.** Drop a dashboard component into the composer, or use the paperclip to attach files. The chip appears in the draft where you dropped it or at the cursor and stays inline when sent. Attach up to three CSV, TSV, JSON, Markdown, or plain text files, with a limit of 12,000 characters per file and 24,000 total. Send files on their own for a local preview. For questions about attachments, the configured model receives the question and file contents and returns a read-only answer. Without a model, Julie shows an excerpt. Conversation history keeps the attachment names and answer. Drafts and attachments needed to retry a failed reply are saved with the conversation.

**Decision trace.** The **Thought for** label above a reply shows how long the server took to prepare it. Expand it to see the scope, calculations, or clarification behind the result. The disclosure includes a trace ID for finding the same request in the local trace file or in a configured collector.

**Correction.** PostgreSQL stores each alias by browser ID and field. An explicit full name takes precedence. A correction updates the relevant alias and preserves the other filters in the preceding query. The browser presents the confidence and interpretation before changing the table. Replies stream into their existing message with a short pause for fast responses and temporary Markdown closing delimiters while the text fills in. Reduced motion skips the animation.

**Drift.** Average deal size by region and currency is easy to connect to an individual sale. The server compares the latest 15 matching deals before and after the insertion. With at least 10 prior deals, a movement of 15% or more posts an insight with both averages and the triggering sale. A fixed-length window stays responsive as history grows. The 15% threshold and sample minimum are heuristics that focus the demo on substantial changes and give sparse cohorts time to establish a baseline.

**Trace export.** Sphere writes metadata-only OTLP traces to `.data/salesroom.sqlite.traces.jsonl` by default. Set `SPHERE_TRACE_FILE` to choose a different path. Set both Langfuse project keys to forward the same chat traces automatically. Use `LANGFUSE_BASE_URL` for the proper region or a self-hosted instance, or set `OTEL_EXPORTER_OTLP_ENDPOINT` or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` to forward to an OTLP/HTTP collector. Traces include routing, timing, counts, and model metadata. Set `OTEL_SDK_DISABLED=true` to turn off all trace exports.

Chat traces include an opaque conversation ID and keep the same trace IDs in the local file and Langfuse. After setting the project keys, run `npm run traces:backfill -- /path/to/database.sqlite.traces.jsonl` to export missing observations from an existing local trace file and verify that each chat trace is readable through Langfuse. The command sends the metadata in the trace file.

## Assumptions and trade-offs

- The app runs locally as one shared workspace. It has no account authentication. PostgreSQL stores Julie’s conversations and unfinished forms. A browser session cookie keeps its history and saved corrections together. Sphere imports older chats from the original browser when it next opens.
- Transactions are stored in UTC and displayed in the browser’s timezone. Calendar-date filters use UTC. The table shows amounts in their original currencies. Activity lets you display amounts in USD (default), EUR, GBP, or CAD using fixed demo rates. One unit of each currency equals 1.00, 1.08, 1.27, and 0.74 USD respectively. Amount filters without an explicit currency compare original amounts. The globe uses approximate viewing angles for fictional sales territories.
- Full snapshots keep reconnect and ordering simple at demo scale. A larger system would need pagination and incremental updates.
- Chat filters combine with AND. They support catalog values, amount bounds, common relative dates, and ISO dates. Free-form model interpretation requires a configured provider and sends the query and relevant catalog values to that provider.

## Sample prompts

**Find large deals.**

> Deals over $20k

**Measure customer concentration.**

> How much of all recorded revenue combined comes from our three highest-grossing customers?

These prompts come from the [browser evals](e2e/sphere.spec.js) and [live agent evals](scripts/live-agent-regression.js).

### Advanced prompts

All eight prompts run in the live model evals. The dated comparisons use a fixed October and November 2026 sales fixture. [Prompt definitions](test-support/composition-cases.js) · [Eval runner](scripts/live-agent-regression.js)

#### 30-day sales assessment

> Give me a comprehensive assessment of our sales performance over the past 30 days compared to the preceding 30 days.
>
> Identify which regions and sales representatives contributed most to revenue growth or decline, and determine whether changes were primarily driven by transaction volume or average deal size.
>
> Identify any unusually large transactions that may be distorting the results, and assess whether we're becoming overly dependent on a small number of customers.
>
> Highlight the three most important findings, support each with actual numbers, and recommend what I should investigate further.
>
> Use your judgment when selecting metrics and making reasonable assumptions. Explain any important assumptions or limitations rather than asking me to clarify unless absolutely necessary.

#### CAD and GBP deal comparison

> For November 2026, compare CAD and GBP deals. For each currency, give the deal count, median deal value, and the share of that currency’s revenue earned from its single biggest customer. Name the biggest customer in each currency. Keep amounts in their recorded currencies and compare the percentages to say which was more concentrated.

#### Sales rep rankings with and without a deal-size cutoff

> Rank sales reps by the dollar change in revenue from October to November 2026, counting only deals worth at least USD 20,000 after conversion. Include a rep only if they had at least three qualifying deals in each month. Show both monthly totals and the dollar change. Then take away the deal-size cutoff, keep the three-deal minimum in each month, and tell me if the leader changes.

#### Returning and first-time customers

> Did returning customers account for most of our November 2026 revenue? A customer is returning if they had any recorded deal before November 1, even in a different region or with another rep. Give the USD-equivalent November revenue from returning and first-time customers, then tell me which region had the highest returning-customer share of its November revenue.

#### Deal size before and after noon UTC

> For November 2026, compare deals closed before noon UTC with deals closed at or after noon UTC, separately for West and International. Give the count, total revenue and median deal size for all four groups in USD equivalents. In each region, which side of noon had the larger median and how much larger was it?

#### Revenue growth with the largest deals removed

> How much did sales revenue change from October to November 2026? Then recalculate after removing exactly the single largest USD-equivalent deal from each month. Name both deals by customer and amount and tell me whether removing them changes the direction of growth.

#### Median and 90th-percentile deal sizes

> Compare West and Central in November 2026 in USD equivalents. For each region give the deal count, median deal size, and 90th-percentile deal size. Show the dollar gap between the two medians and between the two 90th percentiles, and make clear which region is ahead on each.

#### Customer concentration and repeat buying in West

> In November 2026, how much of West’s total revenue came from its two biggest customers combined? Give their names and revenue, their combined share of all West revenue, the total number of West deals, and how many West customers bought more than once that month. Use USD equivalents.
