# Sphere

Sphere is a real-time sales dashboard with a conversational assistant, Julie. It tracks closed deals, lets users query them in plain language, remembers corrections, and surfaces changes in deal size.

![Sphere’s Overview showing demo sales metrics, weekly revenue, the globe, and recent transactions.](docs/screenshot-overview.jpg)

## Sales History

On first startup with an empty database, the configured model generates a fictional sales scenario. Sphere validates the rep rosters, territories, customer tiers, deal sizes, and weekly volume patterns, then generates and saves 12 weeks of transactions. The dashboard and Julie use the same records. Each transaction includes a customer name, original amount and currency, recorded USD equivalent, exchange rate and rate timestamp, region, sales rep, and date.

## Dashboard and Transaction Entry

The **Overview** shows live revenue, deal count, and average deal size. Browse by geography on the globe or in **Activity**. The **Transactions** table shows date and time, client, amount in its recorded currency, region, and sales rep. Open **Julie** and ask for deals by rep, client, region, amount, currency, or date. Resolved filters apply to the table or carry into its **View All** link.

Select **I’d like to log a new transaction.** in Julie to open the form immediately. The dashboard’s **New transaction** button and the [direct transaction page](http://127.0.0.1:4310/transactions/new) open the same form. We put it in chat so you can describe a deal to Julie and edit its fields in one place. You can also enter every field by hand. Opening the form and selecting **Save transaction** work even when model assistance is unavailable.

The form requires client name, amount, currency, region, and sales rep. Country is optional, and Sphere timestamps the sale when it is saved. Currency conversion is captured at save time; the original transaction amount remains visible.

![Julie fills in a transaction draft from a plain-language request for an Ember Works deal.](docs/screenshot-new-transaction.jpg)

## Real-Time Updates

On connection, the server sends a full dashboard snapshot over Server-Sent Events. After a transaction commits, it sends an ordered update containing the inserted, edited, restored, or deleted record and any affected insight window. Browsers update their local records and recompute metrics using the same sales calculations as the server. Open tabs retain their filters, and reconnecting or detecting a missed update loads the current snapshot. **Simulate sales** exercises the same write path. In a 150-deal synthetic workspace, an ordinary transaction update was 465 bytes versus 50,913 bytes for the corresponding full snapshot, a 99.1% reduction in the event payload.

## Julie

Julie accepts ordinary phrasing and follow-ups. Confidence and proposed filters appear above results. Open Activity to see how Julie interpreted and answered the request.

![Julie compares sales revenue by region with a bar chart based on the demo transactions.](docs/screenshot-julie.jpg)

| Confidence | What Julie does |
| --- | --- |
| High | Runs validated deterministic lookups and standard analyses using known names, saved corrections, and reasoning-selected operations. |
| Medium | Runs validated read-only analyses. A model-proposed dashboard filter waits for **Apply**. |
| Low | Asks for the detail that would change the result and keeps the current table filters while waiting. |

If a user corrects John Doe to John Smith, Julie updates that rep filter, preserves the rest of the scope, and remembers the meaning of “John” for later chats in the same browser. A full name takes precedence over a saved shortcut. Julie can also remember durable preferences and business definitions, find relevant lessons by topic in later chats, and revise or forget them on request.

Julie monitors **average deal size by region and currency**. The metric shows when a sale changes the mix of small and large deals. Keeping currencies separate avoids blending amounts in different units. On each save, Sphere compares the latest 15 matching deals before and after the sale, using the available sample. With at least 10 prior deals, a change of 15% or more in either direction produces a **Live Insight** in chat with both averages and a link to the triggering transaction. The rolling window keeps the baseline recent, while the sample minimum and threshold screen out small changes and thin samples.

## Improvements After the Initial Presentation

- Reasoning-led execution now evaluates a grounded candidate against the user's request and delegates to model planning when the candidate is insufficient.
- The transaction table defaults to 25 rows per page, and the server accepts the same amount range as the form.
- Julie now uses a persistent, hierarchical lesson index. The model selects relevant lessons and decides when to save, revise, or forget durable terminology, corrections, and presentation preferences. Lessons can apply across chats in one browser or be restricted to a single conversation. Routine memory assessment now shares Julie’s reasoning and planning requests; additional memory operations run only when needed.
- Each sale records its USD value alongside its original currency and amount, the conversion rate, its timestamp, and its source. Cached daily reference rates reduce external calls, and previously recorded values stay stable when rates change. Existing fictional sales retain their original conversion basis.
- Live dashboard synchronization broadcasts incremental transaction updates. A full snapshot is used on connection and recovery, and the browser recalculates metrics from its local data.

## Run Locally

Use Node.js 24 or later, Make, and a running PostgreSQL instance. Create a local database named `sphere` once.

```sh
createdb sphere
make setup
make dev
```

Open [Sphere](http://127.0.0.1:4310). Setup installs dependencies, creates `.env` if needed, applies the schema, and loads fictional sales into the local database. A fresh database has empty chat history. For a custom PostgreSQL connection, set `DATABASE_URL` in `.env` before running setup. Add `OPENAI_API_KEY` for model-assisted replies, or set `MODEL_PROVIDER=claude-cli` to use a signed-in Claude CLI.

Use `make run` to build and start without file watching. Run `make help` for the full target list.

## Technical Approach

- **Frontend.** React and TypeScript render the dashboard, charts, transaction table, and chat. The globe uses WebGL. The browser applies the same sales filters as the server.
- **Backend.** A TypeScript Node.js service serves the app, streams chat and dashboard events, and uses tRPC for the form catalog. PostgreSQL stores sales, exchange-rate snapshots, insights, chats, drafts, and indexed lessons. A transaction ID makes a retry safe, and qualifying alerts commit with the sale.
- **Agent.** A configured model checks grounded candidate operations before execution and selects further planning when the candidate misses part of the request. The local operation remains available when routing is unavailable. The server validates fields and calculates figures from recorded sales. A transaction write requires user approval.
- **Trade-off.** Incremental updates and full snapshots for recovery keep synchronization simple within one service. At production scale, a durable change feed and shared event distribution would support multiple instances. Authenticated organizations and users would need enforced permissions for records, chats, and lessons.

Run `make check` to check types, build the browser bundle, and run the Node suite. For focused browser checks, run `make browser-install` once, then `make test-ui`. GitHub runs the type, build, and Node check automatically. The Playwright workflow is manual. [Repository specification](docs/README.md)

## Agent Evaluation

We compare three successive versions of Julie and a direct-model baseline on the same sales data and requests. All four use GPT-6 Luna at the same reasoning effort for model calls.

- **Julie (Basic)** uses the original local routing and validated model planning, saved entity corrections, conversation history, and approval checks.
- **Julie (Reasoning)** adds model-led evaluation of the candidate operation before execution.
- **Julie (Reasoning + Memory)** adds persistent, topic-indexed lesson memory, with model-selected learning and retrieval. This is the intended architecture for long-lived, scalable deployments. Its business vocabulary grows through user-provided definitions and preferences, while validated sales tools supply the calculations. Routine requests assess lesson relevance as part of an existing reasoning call; dedicated memory calls handle searches and changes that need them.
- **Direct Luna** chooses from comparable sales tools through native function calling.

<!-- benchmark-report:start -->
Each version uses gpt-6-luna at medium effort on the same 78 cases. [Current paired results](docs/benchmark-results.json) and [historical version results](docs/benchmark-history.json).

| Architecture | Revision | Cases passed | Avg. latency | Estimated model cost | Model calls |
| --- | --- | ---: | ---: | ---: | ---: |
| Julie (Basic) | [2479cbc](https://github.com/alexrao2000/sphere/commit/2479cbc341d27faf10136fc47aec71784504b41c) | 78/78 | 4.11 s | $0.0449 | 117 |
| Julie (Reasoning) | [bc6e3d3](https://github.com/alexrao2000/sphere/commit/bc6e3d3ba4b2a9cb87adfaf6f81b9e74e71a80eb) | 77/78 | 4.65 s | $0.0340 | 155 |
| Julie (Reasoning + Memory) | [1b1f345](https://github.com/alexrao2000/sphere/commit/1b1f3457ae51aded23eecaa794013a8e32c930b6) | 77/78 | 5.97 s | $0.0592 | 164 |
| Direct Luna | [1b1f345](https://github.com/alexrao2000/sphere/commit/1b1f3457ae51aded23eecaa794013a8e32c930b6) | 51/78 | 6.74 s | $0.0645 | 316 |

### Pass Rates by Case Group

| Cases | Total | Julie (Basic) | Julie (Reasoning) | Julie (Reasoning + Memory) | Direct Luna |
| --- | ---: | ---: | ---: | ---: | ---: |
| Live-suite cases | 33 | 33 | 32 | 32 | 21 |
| Multi-turn follow-ups | 32 | 32 | 32 | 32 | 20 |
| Additional comparison cases | 13 | 13 | 13 | 13 | 10 |

### Latency and Estimated Model Cost

![Average latency per case across 50 cases all setups passed. Julie (Basic): 4.11 s, Julie (Reasoning): 4.65 s, Julie (Reasoning + Memory): 5.97 s, Direct Luna: 6.74 s.](docs/benchmark-average-latency.png)

![Total estimated model cost across 78 attempts per setup. Julie (Basic): $0.0449, Julie (Reasoning): $0.0340, Julie (Reasoning + Memory): $0.0592, Direct Luna: $0.0645.](docs/benchmark-total-cost.png)

Latency averages the sum of measured turn times over the 50 cases all 4 setups passed. Estimated model cost and calls include every attempted case. Each row uses one complete run with Basic and Reasoning evaluated concurrently at 2 cases per version and the latest Julie and Direct Luna evaluated at 2 concurrent case pairs. Direct Luna uses the baseline from the current paired run, with the same direct tool implementation across these revisions.
<!-- benchmark-report:end -->

### Memory Cost and Latency

The initial memory implementation used a separate model call to review lessons on most substantive turns. In its [78-case run](https://github.com/alexrao2000/sphere/blob/c3135191ea5ecb65ac1693cac804848dac369100/docs/benchmark-results.json), it made 111 memory-review calls and three binding-learning calls. Relative to the Reasoning version, total input tokens grew from 323,369 to 537,152. The second reasoning pass repeated much of the context. The current architecture assesses ordinary memory relevance and learning intent alongside existing routing or planning, using a bounded topic index and escalating to a dedicated operation when the model needs to search, save, revise, or forget a lesson.

In the optimized paired run, Julie used 164 model calls (down from 268), including two dedicated memory-review calls. Estimated cost fell from $0.1153 to $0.0592, a 49% reduction, and mean latency across the 77 cases Julie passed in both runs fell from 6.90 to 6.14 seconds. The remaining case returned an absolute increase where the evaluation expected a percentage increase. A subsequent planner update preserves the grounded candidate and sets percentage change as the default for improvement rankings. A targeted live recheck passed through model planning. The resulting revision then passed **78/78** in a separate [full Julie regression](docs/benchmark-julie-regression.json) at four concurrent cases, with 163 model calls and $0.0529 in estimated cost. The paired benchmark above retains the measured two-pair latency and cost.

### What the Evaluation Measures

The 78-case suite emphasizes reproducible closed-sales lookups, calculations, scoped follow-ups, and safe actions. Many requests state the relevant entities and criteria explicitly, so simpler deterministic retrieval can score well. Those results provide a useful regression baseline, with limited coverage of the cumulative value of reasoning and memory across different conversations and organizations.

The separate [memory workflows](test-support/memory-holdouts.js) exercise implicit business definitions, mixed-currency comparisons, combinations of saved definitions, temporary overrides, conversation and browser isolation, revision and forgetting, and relevant older lessons among 65 unrelated topics. These workflows extend the evaluation beyond explicit queries with predetermined scopes. The production design would extend the current browser and conversation scope to authenticated users and organizations.

| Memory workflows | Julie (Basic) | Julie (Reasoning) | Julie (Reasoning + Memory) | Direct Luna |
| --- | ---: | ---: | ---: | ---: | ---: |
| Four shared business-definition, override, isolation and revision workflows | 0/4 | 0/4 | 4/4 | 1/4 |
| Retrieve an older preference among 65 unrelated topics | — | — | 1/1 | — |

The final Julie revision passed all five workflows. The first four were also run against the archived Julie revisions and Direct Luna using the same model and effort. The older-topic workflow requires a durable lesson store. [Case-level memory evaluation results](docs/benchmark-memory-holdouts.json).

Run `make eval` for provider-free checks or `make eval-browser` for the browser suite. With model credentials configured, use `make eval-live` and `make eval-followups` to check Julie and `make eval-baseline` for the paired comparison. Use `npm run eval:memory` for the separate memory workflows. [Evaluation setup and methodology](docs/build-and-operation.md#direct-model-baseline)

## Assumptions and Limitations

- Sphere is a shared demo workspace. Chat history and lessons are scoped to the browser session. The workspace has no account-based access controls.
- The data covers closed deals. Questions about conversion, margins, or quotas need records outside the current schema. Date filters use UTC. Fictional and legacy deals retain the original demo conversion rates. New non-USD sales use [Frankfurter daily reference rates](https://frankfurter.dev/) by default; chart display currencies use the demo display conversion basis.
- **A mistake we fixed.** When asked what share of total revenue came from the top customers, Julie used a total that excluded deals recorded in other currencies. We separated the reporting currency from the deal filter. The server now calculates the top customers’ revenue and the total from the same sales scope, using USD equivalents for both. The [concentration regression](scripts/live-agent-regression.js) checks the percentage against an independent calculation across all recorded currencies.

## What to Review

1. Ask for John’s deals in a fresh browser session. Check that Julie shows her scope and asks which John before changing the table. Choose John Doe, correct it to John Smith, and repeat the request after starting a fresh chat.
2. Open the dashboard in two tabs and save a transaction. Check that both tabs update without a refresh. With enough prior deals in the region and currency, a sufficiently large sale also produces a Live Insight that links back to the sale.
3. Try a comparative question and open its evidence links. Check that the linked transactions use the stated dates, filters, and currency scope.

## Sample Prompts

### Resolve and remember a rep

Use a browser session with no saved correction for John. Send each block separately and choose **John Doe** after the first reply.

```text
Show me John’s deals.
```

```text
No, I meant John Smith not John Doe.
```

### Find large deals

```text
Deals over $20k
```

### Measure customer concentration

```text
How much of all recorded revenue combined comes from our three highest-grossing customers?
```

### Advanced Prompts

The dated examples use an October and November 2026 fixture. Adjust the dates if your database covers a different period. [Prompt definitions](test-support/composition-cases.js)

#### 30-day sales assessment

```text
Give me a comprehensive assessment of our sales performance over the past 30 days compared to the preceding 30 days.

Identify which regions and sales representatives contributed most to revenue growth or decline, and determine whether changes were primarily driven by transaction volume or average deal size.

Identify any unusually large transactions that may be distorting the results, and assess whether we're becoming overly dependent on a small number of customers.

Highlight the three most important findings, support each with actual numbers, and recommend what I should investigate further.

Use your judgment when selecting metrics and making reasonable assumptions. Explain any important assumptions or limitations rather than asking me to clarify unless absolutely necessary.
```

#### CAD and GBP deal comparison

```text
For November 2026, compare CAD and GBP deals. For each currency, give the deal count, median deal value, and the share of that currency’s revenue earned from its single biggest customer. Name the biggest customer in each currency. Keep amounts in their recorded currencies and compare the percentages to say which was more concentrated.
```

#### Sales rep rankings with and without a deal-size cutoff

```text
Rank sales reps by the dollar change in revenue from October to November 2026, counting only deals worth at least USD 20,000 after conversion. Include a rep only if they had at least three qualifying deals in each month. Show both monthly totals and the dollar change. Then take away the deal-size cutoff, keep the three-deal minimum in each month, and tell me if the leader changes.
```

#### Returning and first-time customers

```text
Did returning customers account for most of our November 2026 revenue? A customer is returning if they had any recorded deal before November 1, even in a different region or with another rep. Give the USD-equivalent November revenue from returning and first-time customers, then tell me which region had the highest returning-customer share of its November revenue.
```

#### Deal size before and after noon UTC

```text
For November 2026, compare deals closed before noon UTC with deals closed at or after noon UTC, separately for West and International. Give the count, total revenue and median deal size for all four groups in USD equivalents. In each region, which side of noon had the larger median and how much larger was it?
```

#### Revenue growth with the largest deals removed

```text
How much did sales revenue change from October to November 2026? Then recalculate after removing exactly the single largest USD-equivalent deal from each month. Name both deals by customer and amount and tell me whether removing them changes the direction of growth.
```

#### Median and 90th-percentile deal sizes

```text
Compare West and Central in November 2026 in USD equivalents. For each region give the deal count, median deal size, and 90th-percentile deal size. Show the dollar gap between the two medians and between the two 90th percentiles, and make clear which region is ahead on each.
```

#### Customer concentration and repeat buying in West

```text
In November 2026, how much of West’s total revenue came from its two biggest customers combined? Give their names and revenue, their combined share of all West revenue, the total number of West deals, and how many West customers bought more than once that month. Use USD equivalents.
```
