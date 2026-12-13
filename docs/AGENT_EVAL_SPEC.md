# Julie evaluation specification

Check real endpoint behavior and its effects. A plausible reply is insufficient when the underlying numbers, filter, alert, or saved correction are wrong.

## Run the suites

| Command | Coverage |
| --- | --- |
| `npm test` | Full backend suite, including currency arithmetic, transaction retries and persistence, drift, chat, and metadata-only telemetry with local receivers |
| `npm run eval` | Named agent scenarios over fixture sales and the real `/api/chat` endpoint, with a deterministic model double for provider-dependent cases |
| `npm run eval:browser` | Actual browser interactions, including interpretation, evidence links, filtering, and chat tool actions |
| `npm run eval:live` | A small opt-in run against a configured model, with an isolated synthetic database and per-case provider-call counts and latency |
| `npm run eval:followups` | Thirty-one multi-turn chats against the configured model, each with its own synthetic database. Cover conversational scope, direct follow-up answers, historical quotes, ranking membership, draft ambiguity, and transaction approvals. |
| `npm run eval:langfuse` | Run the backend suite and publish case verdicts and durations to the configured Langfuse project |

The live model check uses an OpenAI key, an OpenAI-compatible endpoint, or `MODEL_PROVIDER=claude-cli` with an authenticated CLI. Its default output is local JSON per case. To retry one case, pass part of its name, for example `npm run eval:live -- concentration`. To publish only those case names, verdicts, and durations, opt in with `SPHERE_REPORT_TO_LANGFUSE=1`. Set both Langfuse project keys in an untracked environment file or your shell. See the [runbook](../RUNBOOK.md) for browser and export instructions.

Use `npm run eval:followups -- return-to-first-comparison` to run one multi-turn workflow. Failures print the prompts and synthetic replies to show which turn broke. Cases that apply or reverse edits verify the saved records after the approval step.

## What passes

| Scenario | Required evidence |
| --- | --- |
| Broad or exploratory request | Answer without a blocking question. State the period and show revenue, volume, and average. Check figures and links against the fixture records. |
| Comparative sales assessment | Verify adjacent equal windows, separate region and rep contribution by revenue change, reconcile volume and average-size contributions, test growth with unusually large deals removed from both periods, and compare top account share across windows. Check that the answer gives findings and concrete follow-up investigations. |
| Composed sales queries | Rerun seven fixed prompts on a separate synthetic dataset in the live suite. Check native units, converted amount cutoffs, signed changes, historical customer cohorts, named percentile gaps, exact deal exclusions, and top-customer concentration against independent fixture calculations. |
| Unseen sales analysis | Compose cohort queries and derive figures such as a top-three revenue share or median by rep and month. Check actual values and filter scope against fixtures. |
| Recovery after unexpected results | Force an empty or rejected action and verify the second model decision receives validation feedback and live context. Check that verified draft fields survive, only valid corrections apply, and unavailable sales calculations are explained from the tool results. |
| Execution bounds | Reject invented catalog values, unknown fields, and oversized plans. Check row limits, independent partial results, and provider concurrency. Local analytics should still run when the provider is busy. |
| Recorded change | Verify direction and arithmetic; compare like windows when a single comparison month is requested. |
| Filter and sort | Apply all constraints. Check actual returned IDs and order. Keep full matching totals separate from top-N previews. |
| Interpretation and confidence | Display a resolved scope or proposed filters before results. An unresolved identity leaves the table unchanged. A validated model-backed read can proceed when the plan has sufficient evidence. |
| Ambiguous identity | List real candidates, do not apply an unresolved filter, and reuse a validated correction across a later request or restart. |
| Unseen messy sales requests | Audit casual phrasing, partial clauses, non-ISO dates, amount ranges, compound scopes, and follow-ups with a fixed synthetic snapshot. Score arithmetic and scope separately from whether Julie produced a reply. Reserve different requests for the final check. |
| Mixed request | Return a grounded result plus a specific limitation. Unsupported portions must not create a draft or alter records. |
| Known unavailable data or operation | Return a specific reason and leave the previous filter or sales state intact. A temporary provider failure uses a separate reason. |
| Persistent alert | Save a qualifying sale and observe an alert in an already-open empty chat without sending a message. Verify the threshold, before and after values, and exact triggering ID. Restart and verify the alert can still be retrieved. |
| Ordinary save observation | Save a sale below the alert threshold. Check the receipt and independently verify the updated average for that region and currency. |
| New observations | Ask for a fresh look, add a fixture sale, and ask again. Verify the next reply uses new recorded activity and a repeat with no new deals says so. |
| Guided transaction | Start with a partially filled form, mix manual edits with chat replies, and verify each updates the same draft. Verify that the dedicated Transaction Page exposes the required fields and that a save requires the button or a standalone Yes to the reviewed draft. |
| Transaction approval and undo | Verify a standalone Yes applies the exact reviewed save, edit, delete, or undo in the same chat. Reject stale reviews and changed drafts. Test the undo button with tracing enabled and verify that a reversal adds a new audit event. |
| Restored draft and a short reply | Restore a blank form from saved chat history, omit draft fields from the request, and reply with a new client name. Verify the one existing draft is updated and chats in other sessions cannot inherit it. |
| Vague or unrelated follow-up | For plausible sales wording, check that Julie asks a targeted question when context leaves more than one likely task. For an explicitly unrelated request, check that Julie names the task and explains the boundary. |
| Conversation recall | Continue an unambiguous reference in the current chat, retrieve an older turn when needed, and ask which result the user means when two fit. Search another saved chat only when the user refers to it. Reject lookups outside the current browser session. |
| Trace linkage and privacy | Verify all expected stages share the chat trace ID. Export allowlisted metadata only. A captured private string, browser identifier, or credential fails the check. |

## Regression workflow

1. Reproduce the reported issue with synthetic records through the same app entry point.
2. Grade the interpreted scope, actual result, and any durable effect independently. Use fixed clocks and known amounts. Assert wording only where a user needs a specific reason or disclosed assumption.
3. Keep the case name stable. Include at least one unseen wording or combination when comparing a model or prompt change. Run the relevant slice, then the whole affected suite. Keep deterministic results distinct from live provider runs.
4. When comparing versions, record the Git revision, provider configuration, fixture and suite. In Langfuse, compare case verdicts, outcome and reason metadata, stage latency, and observed token counts. Missing usage remains unknown.
5. Inspect unexpected outcomes and preserve new regressions as cases. A provider run with no credentials or failed access has no model-quality result.

For this curated suite, supported requests should have no unnecessary blocking clarification, ambiguous names should never select a rep without evidence, grounded figures should match the fixture, and unauthorized transaction writes should stay at zero. Model latency is reported as observed. Local case passes do not establish general model accuracy. Cloud publishing is optional and independent of the product’s execution path.

## Messy-sales audit

The live audit used a frozen synthetic snapshot and scored a response only when the requested scopes, calculations, and limitations matched independent fixture arithmetic. Before changes, one of 12 development scenarios was complete. The repeat run completed ten; a targeted rerun resolved the unrequested native-currency restriction in the revenue-share denominator. One comparative request exposed a separate ranking and sample-size requirement. The regression now checks that Julie ranks reps after excluding regions that fall below the minimum in either month. The deterministic fixture includes a rep who closes in an excluded region and reps with fewer than three closes in a qualifying region.

Six separately written scenarios checked top-deal sensitivity, period changes in a follow-up, inclusive native-currency ranges, mixed requests, and UTC hour splits. The first reserved run completed five. On the completed build, a targeted rerun of the multi-turn case and a fresh paraphrase both matched independent December totals for the original two cohorts. These are observations on a small fixture and repeated live runs.
