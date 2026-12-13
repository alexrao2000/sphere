# Julie agent design

Julie is Sphere’s sales analyst. It can retrieve deals, explain changes in recorded sales, help users navigate Sphere, and prepare a new transaction for review. The dashboard and chat use the same SQLite sales records and transaction predicate.

## Request flow

1. The browser posts to `/api/chat` with the conversation ID and its session cookie. The server reads the last resolution and that session’s learned aliases.
2. The interpreter resolves names against the catalog and identifies filters, metrics, comparisons, rankings, or an app action. Common requests use a local query plan. For a novel sales question, the configured model can compose a typed analysis plan from the available dimensions, metrics, and calculations. The server validates catalog values, date and amount bounds, and supported operations. Proposed filters from the model require confirmation.
3. The server computes broad sales comparisons and rankings from recorded sales and a disclosed period. The configured model explains the results in context, using the previous answer when relevant. Figures and transaction links come from the computed results, which are also available if the model explanation fails. It asks a focused question when an unresolved entity or conflicting constraint would change the result. It answers an independent supported part of a mixed request and explains the limitation separately.
4. Application code computes the figures and selects the transactions. The chat stream sends interpretation and confidence before answer text. Trend and ranking replies provide transaction links. A request to display deals can also filter the dashboard.
5. SQLite stores validated aliases by browser and field. Conversation state is separate and includes the current scope or pending choice. Explicit canonical names take precedence over saved aliases. A new closed sale requires a separate Save transaction action.

The model has bounded schemas for intent, sales exploration, files, and transaction drafts. Tool effects come from application code. Customer and rep names are matched as values before applying request limits. Attachment answers are read-only. The local demo uses browser-scoped preferences and has no account authentication.

An approval for a recorded edit or deletion names one transaction and preserves a snapshot of the fields under review. The server checks that the record still matches when approval arrives. Chat saves, edits, deletes, and reversals add immutable before-and-after events in the same SQLite transaction as the write. The browser’s change history lists recent events and which changes are still eligible for undo. Undo also checks the current record and its latest change. It restores the earlier state and appends a reversal event. A request to save an open draft brings the form forward so the user can approve the save from the current reply.

The browser includes the latest visible review’s ID when the user replies. A standalone approval can apply that review once in the same chat. Typed saves compare the live draft with the reviewed fields and share the same idempotency key as the form button. If the draft changes, Julie requests a fresh review.

When an interpretation is rejected, the planner gets one recovery attempt with the original request, current state, its previous proposal, and validation feedback. The same validation applies to the new proposal. Already validated draft fields carry forward. If a detail remains ambiguous, Julie asks about that detail and preserves the pending draft. If a sales tool hits a data limitation, such as a zero denominator, the model receives the partial results and the reason so it can explain what can still be concluded. Recovery calls use the normal workload and spending limits. Langfuse records the recovery stage and outcome without storing the rejected values.

Attachment answers and sales explanations also get one recovery attempt when validation rejects the response. If that attempt fails, the user gets file excerpts or the computed sales results. The chat endpoint catches unexpected execution errors across its flows, leaves the user’s open draft in place, and returns a retryable reply without disclosing implementation details or replaying a write.

## Chat history

SQLite stores the transcript, draft, and last selected chat for each browser session. The browser holds an HTTP-only session cookie. Existing chats and drafts are imported from the original browser once the server can save them. The import also carries forward the existing correction scope. The session cookie keeps casual browser sessions separate in the local demo. It provides no account identity or cross-device access.

## Conversational follow-ups

Julie sends up to six recent messages from the current chat with model requests for conversation and sales. She also retains the previous sales query and its visible result, including the filters and reported figures. She can use this context to explain an answer or continue the analysis. A single plausible reference can carry forward. If several results fit and the choice would change the answer, Julie asks which one the user means.

Julie can search older turns or read another page of the current chat when the recent messages lack a detail. Search spans the user's saved chats only when the user refers to other chats. The server scopes every read to the current browser session and returns only visible message text and conversation titles. Julie treats saved messages and figures as historical evidence. The existing approval controls govern writes. The tool makes up to two reads per turn and logs outcomes without recording search terms or excerpts.

## Confidence and learning

- High confidence means Julie resolved the request from the catalog, a saved preference, or a local analysis rule. It shows the interpreted filters or analytical scope and proceeds. A broad question can use a disclosed default period.
- Medium confidence means the model supplied a validated interpretation. A bounded read-only analysis proceeds with its scope visible. A model-proposed change to the dashboard filters waits for Apply or Cancel. Applying the proposal displays Confirmed.
- Low confidence means an unresolved name, conflicting constraint, or missing detail prevents a reliable interpretation. Julie asks for the specific detail and preserves the current table filters while it waits.
- A validated correction updates the intended field and keeps the other constraints. For example, correcting John Doe to John Smith saves the alias John for future chats in the same browser. Explicit full names still resolve to the named rep. The saved alias survives reloads and server restarts.
- For a transaction draft, Julie can confirm a colloquial country or sales territory, such as mapping a team's Northwest label to West. The alias is stored only after the user confirms or chooses a catalog value and can be reused in later drafts and sales queries.

## Discovery within the sales boundary

A question can be new to the app and still be answerable. Julie uses the same read-only primitives to build comparisons, distributions, and breakdowns. For example, it can rank customers, total the three leading groups, and divide by overall revenue. It can compare two windows by joining region or rep groups by identity. No new handler is needed for each phrasing. Simple cases such as “Revenue by month,” “What’s the median deal size?” and “Revenue in West versus East” also run without a model.

The model supplies a plan with filtered cohorts and optional derived calculations. Server code checks every field, catalog value, date, amount, grouping, metric, reference, and result cap. The plan can describe up to four cohorts and four calculations. A cohort can combine allowed values, exclude values, filter dates and amounts, group by up to two dimensions, and compute up to four measures. Measures include volume, revenue, average, median, 90th percentile, extremes, and distinct or repeat customers. Derived calculations can use full-cohort totals, a ranked group, or the shown groups for additive metrics. Comparisons match groups by identity before calculating change or a within-group share. Plans can enforce a minimum deal count per result group or per region. For a two-period rep ranking with a regional minimum, Julie counts closes per region in each period, keeps only regions that qualify in both, and then ranks reps using those deals. Plans can also rank individual transactions, compare UTC hour ranges, and separate revenue change attributable to deal volume versus average deal size.

Each cohort reads at most 10,001 candidate transactions and computes over at most 10,000. Wider windows ask for a narrower date range. Each cohort displays at most 10 grouped results or matching deal previews. Values come from the transaction store. Julie labels the scopes and conversion basis and links to the underlying transactions when the current dashboard filter can represent the query.

Planning has a deadline of 12 seconds for routine requests or 20 seconds for exploratory ones. A computed trend or ranking can use a separate explanation call. The chat adapter requests at most 1,800 output tokens. Auto mode’s bounded fallback shares the deadline. Claude CLI runs in one turn. Its exploratory route uses low-effort Haiku and records the model in the trace. Sphere admits up to three concurrent provider requests and 30 starts per rolling minute per app process. Local replies remain available during a provider limit. The planner receives the question, relevant conversation scope, and a capped sales catalog. It receives neither full transaction rows nor browser IDs or other conversations.


**Spending cutoff.** The local demo allows up to an estimated $25 across all model calls per SQLite database in a rolling 24 hours by default. Set `SPHERE_MODEL_SPEND_LIMIT_USD` to change the cutoff. The server reserves an estimate before each provider attempt, including Auto’s fallback, and replaces it with reported usage or cost when available. Unknown charges retain their reservation. The shared cutoff applies across browser sessions, so opening another chat or restarting the server cannot reset it. Sales, saved chats, and local answers remain available. Use a provider-level spend limit as a separate backstop for billing across databases or workloads.

OpenAI estimates use published text-token prices for the configured standard models and a conservative estimate for other endpoints or model names. A compatible endpoint’s reported USD charge takes precedence. Claude Code reports an estimated run cost. These estimates can differ from provider billing. [OpenAI pricing](https://developers.openai.com/api/docs/pricing) · [Claude Code cost reporting](https://code.claude.com/docs/en/headless)

The explorer has read-only access to the same sales data the local dashboard exposes. It cannot run user code or SQL, make requests to external sites, read credentials or files, or mutate records. Data scope and action limits are enforced in application code. The current demo has no multi-user authorization, so a shared deployment with distinct data permissions would need those enforced before the dashboard and planner can read records.

## Analytical defaults and live insights

- Unqualified trend questions compare the latest seven days with the preceding seven days. Explicit dates use UTC. “Compared to last month” compares equal elapsed portions of the two calendar months. Two explicitly requested periods are shown with their actual endpoints.
- Revenue, deal counts, and average deal size are derived from the matching records. An explicit currency uses recorded amounts. Across currencies, monetary metrics use the dashboard’s fixed demo USD conversion rates. A zero-count window has no average. A zero prior value has no percentage change.
- Diagnostic answers can separate the effects of deal count and average deal size on recorded revenue. A read-only answer can highlight changes by dimension or link to a recorded alert.
- Julie monitors average deal size because it reveals shifts in the mix of smaller and larger closes. It compares each region within a single recorded currency to avoid exchange-rate effects.
- When a deal is saved, Julie compares up to 15 recent deals before and after insertion. At least 10 earlier deals are required, and an increase or decrease of 15% or more triggers an alert. The rolling window keeps the measure current. The minimum sample and threshold screen out thin baselines and smaller changes. These are operational defaults for the demo.
- SQLite commits the transaction and alert together. Manual saves and the simulator use the same rule. A new alert appears in the active chat, including an empty chat, and is saved under Live insights. The card shows the change, old and new averages, baseline, threshold, and a link to the triggering sale.
- For an ordinary manual save, Julie’s receipt describes how the sale moved the same rolling average, kept it steady, or started a sample. The receipt uses the values computed at insertion. When the save triggers a live alert, the alert carries the observation.
- A request for fresh observations can hand off from conversation interpretation to a new sales query. The agent compares recent recorded activity with the timestamp of the earlier analysis in the chat.
- For an open transaction, the current form values take precedence. If an older client omits draft context, the server reads the open form from that browser session’s saved conversation. Short replies can update the draft through the same validated fields as manual entry.

## Observability and continuous evaluation

Langfuse supports maintenance across prompt, model, and application changes. It complements local tests by showing where a decision was made, which provider was invoked, and how long each step took.

| Signal | Current instrumentation |
| --- | --- |
| Chat outcome | Parent span with route, confidence, tool, reason code when available, attachment count, and learning flag |
| Memory | Read/write stage, saved alias count, whether a conversation had context, and whether a durable correction was written |
| Interpretation and validation | Local route selection, validated model plan outcome, ambiguity, and filter count |
| Draft and attachment tools | Tool type and result kind, with the provider generation as a child where applicable |
| Query execution | Operation, matching counts where available, comparison-period sample count, result groups, exploration query and calculation counts, and row-limit outcomes |
| Model | Requested and returned model when known, provider, schema, latency, token usage when returned, and fallback metadata |
| Regression | Stable Git-backed cases, per-case trace, duration and Boolean verdict in the Langfuse regression environment |

Traces carry allowlisted metadata. Prompts, transaction identities, customer names, attachment content, credentials, and hidden reasoning stay out of exports. Browser aliases improve interpretation for that browser. Regression cases improve shared system behavior across versions.

Keep prompt changes in Git. Use the same deterministic fixture and cases to compare revisions, and use the bounded live eval to compare provider behavior separately. Turn a real failure into a synthetic case with checked results and state effects. A Langfuse export makes verdicts and timings searchable across runs. Managed prompt deployment, automatic cost estimates, user-feedback capture, and automated model judging are proposed extensions.

Trace export is enabled by default. Sphere writes metadata-only OTLP batches beside the database and forwards them when a collector or Langfuse project is configured. Each destination reports failures independently while chat and transaction processing continue. See the [evaluation spec](AGENT_EVAL_SPEC.md) for how to run and read the checks.

Chat responses and saved history hide trace IDs by default. Developers can set `SPHERE_DEBUG_TRACE_IDS=1` outside production to show them. Exports continue to use the same private trace IDs in either mode.

Relevant code includes the [agent](../server/agent.js), [sales intent and validation](../server/sales-intent.js), [analysis](../server/sales-analysis.js), [exploration](../server/exploration.js), [store](../server/store.js), [telemetry adapter](../server/telemetry/otel.js).
