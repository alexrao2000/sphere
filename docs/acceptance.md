# Acceptance specification

Generate automated checks alongside the application. Use independent fixture arithmetic and assert observable outcomes such as exact deal IDs, figures, links, stored state, browser geometry and stream order. Use injected fixtures for the required checks. Live-provider checks are additional coverage.

## Fixtures

Apply the same migration to an isolated PGlite database. Use an injectable clock and model. Use deterministic timestamps, stable fixture IDs, and disposable database directories for restart and migration tests. For browser checks use UTC fixture clock `2026-12-10T18:00:00Z`, 1320 × 850 default viewport, 390 px for phone cases, and reduced motion by default. Opt into motion for animation tests. Start the fixture on `127.0.0.1:4315` or `SPHERE_TEST_PORT`, with a single Playwright worker waiting on `/api/snapshot`. Allow `SPHERE_BROWSER_CHANNEL=chrome`. Keep fixture model capacity independent of the production cap so consecutive browser tests exercise the intended routes.

For the offline demo, use expansion share 0.35 and the rosters and parameters below. Unmarked reps are based in the United States.

| Territory | Currency | Typical amount | Weekly deals | Roster |
| --- | --- | ---: | ---: | --- |
| West | USD | 15,000 | 3 | John Smith, Sarah Chen, Lucía Mendoza (Mexico) |
| East | USD | 7,500 | 4 | John Doe, Malik Price |
| Central | CAD | 9,000 | 2 | Nia Patel (Canada), David Brooks |
| International | EUR | 12,500 | 3 | Ananya Mehta (India), Lena Hoffmann (Germany), Olivia Clarke (United Kingdom) |

For each territory create Beacon, Foundry, Signal, Stack, Cedar and Pavilion accounts suffixed with the territory name. Cycle through the roster's distinct countries in order and through Enterprise, Growth and SMB. The twelve multipliers are `[0.8, 0.7, 1.1, 0.9, 1, 1.2, 1.1, 1.3, 0.8, 1.4, 1.5, 0.9]`. Use the normal seed materializer.

### Independent arithmetic fixture

Use these ten deals in separate deterministic analysis cases. Amounts below are currency units. Give each a distinct ID, set 2026 UTC timestamps and use the specified rep from the demo roster. For tests depending on geography populate the country explicitly.

| UTC date/time | Client | Region | Rep | Amount |
| --- | --- | --- | --- | --- |
| Oct 2 09:00 | Acme | West | John Smith | USD 10,000 |
| Oct 4 13:00 | Atlas | Central | Nia Patel | CAD 20,000 |
| Oct 7 11:00 | Acme | East | John Doe | GBP 10,000 |
| Oct 10 13:00 | Cedar | West | Sarah Chen | USD 5,000 |
| Nov 2 09:00 | Acme | West | John Smith | USD 40,000 |
| Nov 3 12:00 | Beacon | West | Sarah Chen | USD 20,000 |
| Nov 4 11:00 | Acme | East | John Doe | GBP 20,000 |
| Nov 5 12:00 | Cedar | Central | Nia Patel | CAD 10,000 |
| Nov 6 14:00 | Beacon | Central | Nia Patel | CAD 30,000 |
| Nov 7 08:00 | Delta | International | Ananya Mehta | EUR 10,000 |

- October and November totals are USD 42,500 and USD 125,800 equivalent. Removing the largest USD-equivalent deal in each month removes Atlas and Acme respectively and leaves USD 27,700 and USD 85,800. Growth stays positive.
- The three highest-grossing November clients are Acme (USD 65,400), Beacon (USD 42,200), and Delta (USD 10,800). Their combined USD 118,400 is approximately 94.12% of the full USD 125,800.
- November returning-client revenue is USD 72,800 from Acme and Cedar. First-time revenue is USD 53,000 from Beacon and Delta. East has the highest returning share at 100%. Cedar qualifies even though its October deal occurred in West.
- November CAD has two deals, median CAD 20,000, and largest customer Beacon at 75% of CAD revenue. GBP has one deal, median GBP 20,000, and largest customer Acme at 100%. Compare the percentages.
- November West before noon has one USD 40,000 deal and at or after noon has one USD 20,000 deal. International before noon has one USD 10,800 equivalent deal and the later window is empty. Keep a missing median distinct from zero.
- November West has median USD 30,000 and p90 USD 38,000, Central has median USD 14,800 and p90 USD 20,720. Both groups contain two deals. Show the USD 15,200 median gap and USD 17,280 percentile gap.

## Backend and domain test matrix

| Area | Acceptance cases |
| --- | --- |
| Startup and data import | Reject an invalid scenario with no partial writes. Seed once and reopen offline. Run migration twice. Import supported SQLite data into an empty database with stable IDs and ordering. Reject import into a populated target. |
| Geography and filter parity | Cover every country, legacy hashing, U.S. territory scope, and geographic marker projection over multiple turns. Match client/rep, exclusive dates, amount bounds, countries and currencies identically in browser and server. Round-trip punctuation, spaces and UTC timestamps in links. |
| tRPC and REST | Return the catalog shape, write through both endpoints, reject malformed or duplicate-conflicting values, and confirm identical retries return the same sale. Verify a concurrent retry produces one row and at most one insight. |
| Snapshots and drift | Subscribe two tabs, save a sale, and verify that each receives the same incremental transaction update and computes matching aggregates and insight. Verify ordered and duplicate-safe revisions across edits, deletions, undo and concurrent saves. Reconnect and read current state. With 15 prior deals of USD 1,000 a USD 3,250 sale yields exactly a 15% rise and an alert. A USD 3,249 sale falls below threshold. Ten or more prior deals can also yield a decline. Nine prior deals never trigger, and a sale in another currency never enters the baseline. |
| Simulation and receipts | Start only on confirmation, publish from the shared write path, then pause and verify no later scheduled writes. Test first-workspace and same-currency one-match and no-match receipts, a below-threshold receipt, and an unsolicited alert. |
| Stream and rich output | Assert status, interpretation, ordered deltas and final reply. Verify Markdown delimiters, tables, links and text survive streaming and history. Match chart values to aggregates and reject invalid chart plans. Distinguish a numeric chart from a process diagram and verify directions stay grounded in the featured workflow. Test a bare diagram request after a workflow explanation, after reopening that chat, and in a fresh chat where the user supplies the subject on the next turn. |
| Memory and isolation | Import local history once, save drafts, restart then reopen the same browser session, and keep unrelated sessions separate. Test revision conflict, title fallback/cap, bounded older-message reads, explicit cross-chat search and cross-chat references that should remain unresolved. |
| Intent and ambiguity | Check confidence and table state for local lookup, model filter, invalid model values and clarification. Resolve ambiguous John, ground a correction and reuse it in a fresh chat. A full name overrides the alias. Follow-ups preserve unrelated filters, and explicit restarts clear prior scope. Keep unsupported requests and social turns from mutating filters or aliases. |
| Advanced analysis | Reproduce the independent fixture outputs. Add a larger October/November ranking fixture where a converted USD 20,000 threshold and a three-deal floor in both periods affect the leader. Verify ranking membership, both totals and change, volume and average drivers, sample-limited reads, top-customer denominator, and evidence URLs. |
| Mixed and ambiguous follow-ups | Complete supported analysis with a specific limitation for missing margin, quota or conversion data. Resolve date and client terms in context. Reply to an exact earlier result with its original value, then contrast with a fresh total if asked. Distinguish repeated purchases from first-time/returning status. |
| Review and authorization | Prepare a draft with no insert, review it, and save once with the exact current affirmative. Reject obsolete approval IDs and stale or cross-conversation reviews. Require review for a single edit/delete, preserve other rows, reject bulk changes and audit each workspace effect. Test cancel, repeated approvals, stale undo and successful undo of create/edit/delete. Sandbox proposals and changes stay scoped. |
| Provider and attachments | Check strict schema, complete results and the Auto fallback condition against a fixture transport. Test invalid or oversized text attachments, local file preview, retry and excerpt recovery, provider timeouts, call concurrency, and rolling spend before/after restart. |
| Telemetry | Verify metadata-only local and forwarded traces, parent/child spans, optional trace ID correlation, sanitized history, disabled mode, separate regression verdicts, and an exporter failure that leaves the user reply available. |

## Browser test matrix

- Delay texture and sales results separately. Verify the background, first globe paint, and each panel reveal in order without exposing incomplete controls.
- Use both widths and motion settings for header selection, collapse and focus, compass/carousel navigation, globe drag and pin toggles, and the tour.
- Exercise chart metric, time range and grouping combinations. Zoom and reset, rotate pie, switch scatter axes, compare hover and selection, save/reopen a mark note, and open each drill-down. Inspect links with encoded scope in a new tab and after a later chat reply.
- Verify sorting across pages, pagination independent of panel size, staged long-page rendering, filter chip removal and clear-all, and linked table availability while chat history loads.
- Drag dashboard edges, corners, divider and docked row. Assert matching outer edges and stable shared columns. Resize the floating chat from all edges. Reorder each supported group and reload. Cancel an attachment drag without changing panel order.
- Attach a dashboard item, chart mark, file, long paste and deal row using the supported input methods. Verify removable chips, stable line geometry, focus, no accidental click, correct context, and full pasted text.
- Move between floating, docked, and full chat with a draft and a partially scrolled transcript. Check launcher retraction, chat history, title overflow, receipt alignment, first-send movement, reduced-motion behavior, short-reply height, and long reply scrolling.
- Test the entire workflow from each transaction form entry point, including a manual save after model failure, a restored draft, a narrated save with review, and another tab receiving the update. Confirm an alert can appear in an empty chat and link its exact deal.
- Review an edit or deletion in chat, approve, observe the resulting record, undo, and load the conversation in another tab to check status reconciliation.
- Confirm Activity is absent when there is no explainable detail, groups repeated scope, and shows meaningful timing. Reload a report with a table, chart or diagram and verify the content, accessible controls, and copy behavior.

## Live evaluation

Run `npm run eval:live` with a configured provider. Check the same numbers and absence or presence of writes as the deterministic suite. Use fresh synthetic data and record pass/fail, duration, model calls and diagnostic details on failures. Include broad trends, ambiguous names, standard ranking, compound analysis, retention of supported parts, drift explanation, 30-day assessment, top-client concentration, native CAD/GBP medians and shares, minimum-size/volume rep ranking, returning customers, UTC day slices, removal of single outliers, percentile comparisons, and notes/draft recovery. Accept an optional case-name filter such as `-- concentration`.

Run `npm run eval:followups` with a separate temporary database per case and an injected fixed date. Include held-out phrasings for returning to the first comparison, explaining ranking changes, borrowing only a cutoff across chats, restoring a quoted historical answer, resetting date and currency, ambiguous calendar words inside a customer name, missing data with a safe partial answer, and a report during a draft. Include stale/cross-chat approvals, replay after cancel, and a historical lookup that cannot approve a write. Support filtering by case name, including `-- return-to-first-comparison`. Save each model exchange through the real chat history API as the browser does.

Use `npm run eval:langfuse` for the backend baseline with credentials. Browser or live single-request cases can publish via `SPHERE_REPORT_TO_LANGFUSE=1`. Verify trace metadata and verdict counts without requiring an external exporter in the default suite.
