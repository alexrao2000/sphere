# Data and HTTP specification

## Sales and geography

A recorded transaction is `{ id, customer, amountCents, currency, usdAmountCents, conversionRate, conversionTimestamp, conversionSource, region, rep, date, country? }`. `amountCents` and `currency` retain the original value and denomination. `conversionRate` is USD per original currency unit; `conversionTimestamp` is the observation time of that rate, and `conversionSource` identifies identity, demo, or Frankfurter reference/cache. Persist amounts as integer minor units and the conversion rate to 12 decimal places. Dates are ISO UTC instants. Country can be null. Regions are West, East, Central, International. Convert each sale to USD cents at recording time, and aggregate the stored USD values. Existing fictional and imported deals are backfilled using their original demo rates (USD 1, EUR 1.08, GBP 1.27, CAD 0.74). Display the original amount and currency on deal rows. For a single recorded-currency report use native amounts by default. For mixed currencies use USD equivalents and label that treatment. Dashboard chart display currency is independent of the filter on recorded currency and uses the demo display conversion basis.

Keep a static alphabetized country catalog with two-letter codes, stable English names, latitude and longitude. Map codes to UN M49 continents, splitting the Americas into North and South America and including Antarctica, Taiwan and Kosovo. A country with positive recorded revenue is eligible for a globe pin. Country and sales territory are independent. The U.S. pin can narrow results to West, East, or Central while retaining United States.

For a legacy row with missing country, derive a stable default using an unsigned 31-based character hash over its trimmed lowercase customer name. Select the hash modulo the length of the applicable list.

| Region and currency | Ordered country codes |
| --- | --- |
| West | US, US, US, MX |
| East | US, US, US, BS |
| Central, CAD | CA |
| Other Central | CA, US, CA |
| International, GBP | GB |
| International, EUR | FR, DE, ES, NL |
| International, USD | GB, SG, AU, JP |
| International, CAD | CA |

Preserve stored values during import and supply the same fallback in reads. Use the supplied catalog country when present. Use `Unassigned` when grouping a value with no resolved geography.

## Shared filters and analytics

- Filters are optional AND predicates on `transactionId`, `rep`, `region`, `customer`, `currency`, `continent`, `country`, `from`, `until`, `minCents`, `maxCents`. Lower date bound is inclusive, upper bound exclusive. Support ISO day and UTC timestamp bounds. Amount bounds are inclusive in recorded cents. Convert strict wording to the next or previous cent.
- Evidence URLs use `/?view=transactions&<encoded-filter-keys>#transactions-heading`. Accept v4 UUIDs and legacy 32-digit hex transaction IDs. Parse known keys only and validate their length, dates and cents. Preserve encoding for punctuation, spaces and accents.
- Basic sales metrics are revenue, count, average, largest deal, active reps, and customers with more than one deal. Count customers case-insensitively. Basic average is rounded cents and zero for an empty cohort. Analytical averages and quantiles distinguish an empty sample.
- A snapshot is `{ revision, asOf, transactions, insights, analytics, seedSource, simulationRunning }`. The revision increases for each workspace change or simulation toggle within the running service. Sort deals newest first, using insertion sequence to resolve equal timestamps. Analytics include overall metrics, metrics by territory, territory revenues, and 12 Monday-start UTC week buckets ending in the current week. Empty groups have zero totals. Include the 30 most recent insights, oldest first within that set. Clients apply updates in revision order, ignore duplicates, and reconnect when a revision is missing. They recalculate analytics from the updated local transaction collection using the same shared calculations as the server.

## PostgreSQL

Use schema `sphere` and search path `sphere,pg_catalog`. Run the idempotent migration in a transaction with a migration advisory lock. Use parameterized statements, a pool with maximum 5 connections and a five-second connection timeout, and a safe-integer check for BIGINT values returned as JavaScript numbers. Provide an injectable database interface with query, transaction and close so tests use the real migration in embedded PostgreSQL.

| Table | Required shape and invariants |
| --- | --- |
| `metadata` | Text key primary key and text value, including the seed/import source marker. |
| `reps` | Name primary key and home region. |
| `transactions` | Text ID primary key, unique BIGINT identity sequence, required customer, positive BIGINT amount_cents, currency, usd_amount_cents, conversion_rate, conversion_timestamp, conversion_source, region, rep FK, date, nullable country. Index date and region/currency/date descending. |
| `insights` | ID primary key and FK to transaction, unique identity sequence, date, JSON payload stored as text. |
| `memory_lessons` | Browser scope and lesson ID, optional conversation restriction, hierarchical topic, kind, content, evidence, source conversation, optional validated binding, revision, updated timestamp. Indexed by scope, topic, and full text. |
| `aliases` | Compatibility projection of browser-wide validated bindings, synchronized with their lessons. |
| `exchange_rates` | Cache keyed by requested date and original currency, with USD rate, actual observation timestamp and fetch time. |
| `model_spend` | Identity ID, start epoch milliseconds and nonnegative integer USD micros. Index start time. |
| `agent_turns`, `agent_reply_context` | Text scope primary key and JSON payload. Keys include conversation where applicable. |
| `sandbox_plans` | Primary key ID, scope, conversation, status and reviewed payload. |
| `sandbox_rows` | Key scope/transaction_id, identity sequence, plan_id and nullable payload for a sandbox edit or tombstone. |
| `transaction_change_events` | Text ID, unique identity sequence, scope, timestamp, unique nullable undo_of and JSON before/after payload. Index scope/time. A trigger rejects updates and deletes. |
| `transaction_change_heads` | One latest change ID per affected transaction ID. |
| `chat_sessions` | Session ID primary key, private scope, nullable active thread and integer chat_return_used defaulting to zero. |
| `chat_threads` | Key session_id/thread ID, session FK, integer revision, JSON text payload and nullable title. |

## Startup and seed

Run the schema migration as part of setup. At startup, check the `seed_source` marker and seed if absent. Serialize writes so startup, inserts, changes, and undos cannot interleave at a point that gives the wrong baseline or duplicates a write. Seed marker, reps, and deals commit together. Concurrent starts may generate a candidate but only one commits. A failed scenario leaves the empty database ready to retry. A populated database starts without a model.

For a fresh start, request a fictional B2B SaaS scenario with schema name `sales_scenario`, deadline 60 seconds, and output cap 4,500 tokens. Ask for parameters for four territories. West uses USD and the workspace uses at least two currencies. Each territory supplies a typical amount of 3,000–35,000, 2–5 weekly deals, expansion share 0.10–0.65, and one to five unique fictional reps assigned to markets. Require John Smith and Sarah Chen in West/United States, John Doe in East/United States, representation in West/Mexico and Central/United States and Canada, and International/India plus two additional markets chosen from United Kingdom, Germany, France, Japan, Australia, Singapore, Brazil and South Africa. Ask for 24 customers and accept 20–40. Require one per represented market, four per region, unique names, and coverage of Enterprise, Growth and SMB. Require 12 weekly multipliers from 0.6 through 1.6 with at least 0.35 spread.

Initialize a 32-bit LCG from the little-endian first four bytes of SHA-256 of the JSON scenario. Advance with multiplier 1664525 and increment 1013904223 modulo 2³². Generate the current week and 11 prior Monday UTC weeks. Place sales in the first five days, clipping the current week to elapsed time. Scale weekly counts by the scenario multiplier and current elapsed workweek with a 0.35 floor. Round and keep at least one deal per territory per week. Cycle through each territory’s accounts and the relevant country's reps. Use segment multipliers 1.95, 1.1 and 0.55, random factor 0.74–1.26, and a 1.5 multiplier for a qualifying repeat expansion. Round to the nearest 25 currency units. Generate stable 32-hex IDs from the scenario digest and row index. Record source `live-model`. A compiled-in scenario supports offline demo seeding through the same validators and generator.

The SQLite import command reads the existing tables from a read-only source using Node's SQLite module. Require the source metadata and transactions tables. Copy matching columns for all supported tables in dependency order, including the source marker, spend ledger, change journal and heads when present. Keep IDs and history. Use source row IDs as sequences where needed and advance destination identities after import. Refuse any destination already containing Sphere rows. Commit the import atomically.

## Sale writes and alerts

A sale input supplies v4 UUID `id`, `customer`, decimal string `amount`, `currency`, `region`, `rep`, and optional `country`. Trim the customer, require 1–80 characters, reject control characters, and accept 0.01–99,999,999,999.99 with at most two decimal places. Require a known rep, region and currency. A country, when provided and nonempty, must be in the catalog. Stamp the server's time. Every entry point uses this validation and write service. New USD sales use identity conversion. For other currencies, fetch a batch of daily reference rates and cache the results for the requested date; today’s cache is refreshed after an hour. If the provider is temporarily unavailable, use a previously observed reference rate and record its original timestamp and cache source, or reject the sale with a retryable response when no observation is available. Retries preserve the saved conversion; changing the amount retains its rate, and changing currency obtains a quote for the original transaction date.

An identical retry returns the original transaction with `duplicate: true` and emits no update or new insight. A reused ID with any different sale field is a conflict. Concurrent requests for the same ID have the same outcome rules. Chat writes append a creation event in the same commit and return an observation to the submitting conversation.

For an insert, read up to 15 earlier deals in its region and recorded currency, newest first. Compute the before mean and the after mean with the new deal inserted, dropping the last baseline deal if the window was full. Return `beforeCents`, `afterCents`, `sampleSize`, `updatedSampleSize`, change when available, and a first-workspace-deal flag when applicable. With at least 10 prior deals and absolute relative change at least 0.15, persist an insight keyed to the new transaction in the same commit. Use the insight payload `{id,date,customer,dealCents,region,currency,beforeCents,afterCents,percent,sampleSize,thresholdPercent}`, with `percent` rounded to one decimal place. Negative changes qualify. A sparse baseline still produces a chat receipt.

The simulator starts paused. On confirmation, schedule synthetic sales drawn from the recorded distribution, defaulting to a random delay from 5 to 15 seconds. Submit with the regular write path. Stop cancels future timers and waits for any in-flight submission. Toggle and committed writes publish current state.

## Routes and streams

Serve `/`, `/chat`, and `/transactions/new` with the same HTML shell. Serve only allowlisted assets by GET or HEAD. Set `nosniff`, no-referrer and a same-origin CSP with inline styles allowed, objects disabled, no base URI, and no embedding. API results use `no-store`. JSON writes require `application/json` and an object. Default limit is 8192 bytes. Return `{error}` for validation or route errors. Use 400 for invalid input, 401 for missing required session, 404 for missing route/resource, 409 for conflicts, 413 for oversized payloads, 415 for media type, 503 for temporarily unavailable exchange-rate observations, and a generic 500 for unexpected errors.

| Method and path | Contract |
| --- | --- |
| GET `/api/catalog` | Reps `{name, homeRegion}`, customer names, countries, currencies, regions, rates. |
| GET `/api/snapshot` | Full current snapshot. |
| GET `/api/events` | SSE `snapshot` on every connection and `update` after a committed workspace change or simulation toggle. An update includes `revision`, `asOf`, and a transaction upsert or delete, a changed simulation flag, or the affected bounded insight window as applicable. Serialize commits, subscriptions and publications in one service. Send `retry: 1000`, heartbeat comments every 15 seconds, and close stalled clients over a 256 KB write buffer. A reconnect gets current state. |
| POST `/api/transactions` | Validated transaction insert. Return 201 for new, 200 for duplicate, 409 for different payload with same ID. |
| POST `/api/chat/transactions` | Same write with chat audit and observation. Resolve scope from cookie first, then legacy body scope. Clear the conversation's pending review. |
| POST `/api/simulation` | Boolean `running` in and `{running}` out. |
| tRPC `/api/trpc/` | `transactions.catalog` query and `transactions.create` mutation. Use the same schemas and services. Disable batching. Map 400/409 to tRPC equivalents. |
| POST, GET, PUT, PATCH `/api/chat/history` | Open/import, retrieve, revision-checked save, or activate/mark chat return. History POST and PUT allow 8 MiB. |
| POST `/api/chat/history/title` | Body `{id}`. Return `{title}` for the session's thread, or null. |
| POST `/api/chat/transaction-change` and `/api/chat/sandbox` | Body `{scope?, conversationId?, planId, decision}`. Accept approve, cancel, undo or check. Return scoped plan or current undo status. |
| POST `/api/chat` | Resolve and answer a chat turn. Return JSON by default or SSE if requested with Accept. |

For chat use a 768 KiB body limit. Require a nonblank message up to 4,000 characters and a v4 UUID scope from session or legacy body. Optional v4 UUIDs are `conversationId`, `replyTo`, `approvalId`, `draftAttemptId`. Optional fields are `previousTopic: 'identity'`, `files`, up to four `transactionIds`, bounded `chartNotes`, and `transactionDraft` with only allowed fields. Validate attachments before calling a model. Return `{kind,message}` plus applicable fields for Markdown, scope, confidence, choices, turn ID, reports, previews, tool/draft updates, notes, visual or diagram, review, notices, and trace. A provider failure can be an ordinary chat response with a reason code.

In SSE emit `status` with `{message:"Interpreting…"}` first, then `interpretation`, `delta` frames with `{text}` of up to 22 Unicode code points, and `done` containing the authoritative full reply. Use `failed` with `{error}` for a stream failure. Event payloads are JSON. Interpretation carries applicable confidence, filters or scope, trace, a Boolean Markdown flag, tool name, and a Boolean transaction-review flag. [Browser rendering](browser-workspace.md)

## Sessions and change replay

POST history accepts `{threads?, active?, legacyScope?}`. Create a UUID session and scope, adopting a valid legacy scope for migrated clients. Issue `sphere_chat` or `sphere_chat_<host-port>` scoped to `/api/chat`, HTTP-only, SameSite Strict, one-year age, Secure under TLS or production. Import browser history once without replacing existing threads. GET reads only the cookie session's records. Return threads, active thread, and the chat return flag. A thread contains ID, greeting, updatedAt milliseconds, latestChoice, transcript entries, composer draft, optional title and revision. Reserve `00000000-0000-4000-8000-000000000001` for Live Insights.

PUT `{thread, revision}` saves a changed payload only if the revision matches, including revision zero for a new thread. Return the new revision, or the stored revision for an identical retry. Keep a conflicting local edit available and report 409. PATCH accepts `{active}` or `{chatReturnUsed:true}`. Preserve the session's active selection and asynchronously title substantive threads. Restore current undo state on history reads and strip trace IDs unless debug exposure is enabled outside production.

A reviewed workspace edit/delete/undo is scoped to one record, browser and conversation. Persist the reviewed state to detect staleness. Effect and append-only event commit together. A sandbox request affects only its scoped overlay or tombstone. A revert requires the latest change head and expected record state, appends a new event tied to the original, and is idempotent when already undone. Maintain referential integrity for insights when removing or restoring records. Publish the committed upsert or deletion after a workspace change, reversing the direction for undo. Update the bounded recent-insight window when a deletion or restoration changes its membership. [Review behavior](julie.md)
