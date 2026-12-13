# Sphere and Julie Design

![Browser, Node.js API, PostgreSQL, model providers, and trace export](sphere-architecture.svg)

## Application Structure

React renders the dashboard, charts, transaction table, and Julie’s messages, forms, and history. TypeScript controllers handle WebGL, gestures, editing, and streamed replies. The browser and server share date, currency, and filter logic. The [browser entry point](../public/app.ts) and the [HTTP service](../server/http.ts) connect those layers.

The Node.js service serves the browser bundle and API. PostgreSQL holds transactions, alerts, chat history, drafts, aliases, approval reviews, and the changes users can undo. An HTTP-only browser session cookie scopes chat data and corrections. The demo uses a shared sales workspace without account authentication. The [store](../server/store.ts) and [database adapter](../server/database.ts) define persistence.

## Seed Data and Live Transactions

An empty workspace makes one structured model request for a fictional sales scenario. The [seed generator](../server/seed.ts) validates the scenario and uses a seeded random sequence to materialize 12 weeks of deals. The seed marker and rows commit together. Subsequent starts reuse the stored history. The demo seed command uses the same generator with a fixture scenario.

The dashboard shortcut, Julie’s **I’d like to log a new transaction.** button, and the direct `/transactions/new` route open the same editable form locally. The form loads its catalog through [tRPC](../server/transaction-rpc.ts) and saves through the chat transaction endpoint so the receipt stays with the conversation. Both paths work independently of model availability. Users can enter every field manually, and model assistance is available when they describe deal details in chat. The chat endpoint, tRPC mutation, REST API, and simulator share validation and the write path. The server timestamps each new sale and uses its transaction ID to recognize retries.

The [HTTP service](../server/http.ts) broadcasts full snapshots over `/api/events` after a commit. Each new connection receives a current snapshot. The browser reapplies its filters to the updated rows. Serving one snapshot stream from one process keeps reconnects and ordering simple at demo scale.

## How Julie Answers

1. The chat endpoint loads the current session’s aliases, recent exchange, and resolved sales scope. Julie matches names and fields against the catalog. Standard lookups and summaries use application code. The configured model can interpret more varied wording or propose a structured analysis.
2. The server validates the proposed plan against allowed fields, values, calculations, and execution budgets. It asks a focused question for an unresolved detail. A model-proposed dashboard filter requires **Apply**. Validated read-only analysis can proceed with its scope visible. The [agent](../server/agent.ts), [intent parser](../server/sales-intent.ts), and [analysis engine](../server/exploration.ts) implement these steps.
3. The server computes values and generates links from sales data. Julie can summarize computed facts in context. Interpretation and confidence stream before the answer text. A provider failure can leave computed results available, and an independent supported part can still be answered when another part lacks data.
4. A validated correction updates the relevant filter and saves the alias by browser and field. An explicit canonical name takes precedence. Corrections survive reloads and server restarts and apply in fresh chats within the same browser.

A follow-up can narrow the prior scope or replace a named dimension while preserving unaffected constraints. Julie receives up to six recent messages on relevant model calls. It can make up to two reads of older messages. Access to other saved chats is available when the user refers to them and stays within the current session. Earlier messages and figures provide historical evidence. [Conversation access](../server/conversation-memory.ts)

Conversation replies distinguish an inferred meaning from an established one. When context supports interpreting a familiar word as a name or specialized term, Julie returns the assumption separately and Sphere displays it. A retraction such as “JK” is acknowledged in the context of the previous turn. [Conversation replies](../server/chat-follow-up.ts)

## Transaction Approval

Julie can fill the open draft from chat and the user can edit the same fields directly. A request to save brings the form forward for review. The save button or a standalone **Yes** to the current review approves the exact draft. Changes to the draft require a fresh review.

Edits, deletions, and reversals require approval tied to one record in the current chat. The server checks the reviewed fields against current data. Approved chat writes and reversals append before-and-after events in the same PostgreSQL transaction. Undo checks the latest change before restoring the prior state. Sandbox changes use a browser-scoped copy of the affected records. [Approval handler](../server/transaction-approval.ts)

## Analysis and Live Insights

An unqualified trend compares the latest seven days with the preceding seven. Calendar bounds use UTC. A native-currency result uses recorded amounts, and cross-currency comparisons use fixed demo USD rates. A zero-count window has no average, and a zero baseline has no percentage change.

The planner can compose up to four cohorts and four derived calculations using allowlisted sales fields and measures. Each cohort computes over at most 10,000 candidate rows, and results use bounded previews. Wider queries prompt for a narrower scope. Application code computes every reported measure. [Analysis engine](../server/exploration.ts)

On insert, Sphere compares up to 15 recent deals for the sale’s region and recorded currency before and after adding the deal. A baseline of at least 10 and an absolute change of at least 15% create an insight in the same commit. The metric shows shifts in typical deal size while isolating currency units. The alert includes both averages, the baseline, and the triggering sale. Existing open chats can receive it without sending a prompt. A normal chat save also gets a receipt with the sale’s effect on the average. [Drift calculation](../server/sales.ts)

## Model and Trace Boundaries

The [model adapter](../server/model.ts) supports OpenAI, compatible endpoints, and the authenticated Claude CLI. It sends the relevant query, sales catalog, and conversation context. Attachments are sent to the model for attachment questions. Tool execution, validation, and write approval stay in the server. The [request budget](../server/model-budget.ts) caps concurrent calls, call starts, and time. The PostgreSQL spend ledger shares a rolling 24-hour cutoff across browser sessions. Set `SPHERE_MODEL_SPEND_LIMIT_USD` to change the default estimated $25 cap.

[OpenTelemetry](../server/telemetry/otel.ts) records allowlisted routes, statuses, timings, counts, and model usage. It writes a local JSONL trace file at the configured `SPHERE_TRACE_FILE` or the default `.data/salesroom.sqlite.traces.jsonl`. The legacy filename is independent of the storage engine. Set both Langfuse project keys or an OTLP collector URL to forward metadata. Request text, transaction identities, attachment contents, and credentials stay out of the export. Developers can expose private trace IDs locally with `SPHERE_DEBUG_TRACE_IDS=1`. [Evaluation checks](AGENT_EVAL_SPEC.md)

The optional [Vercel preview workflow](../.github/workflows/vercel-preview.yml) serves the static browser build and forwards API requests to a separately running Node service with its own PostgreSQL database. The same application can serve both the browser and API from Node.
