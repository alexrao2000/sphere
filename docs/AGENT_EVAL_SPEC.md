# Julie Evaluation

Sphere tests Julie’s answer, the data behind it, and any change to the dashboard or saved state. The suites use synthetic transactions and independent calculations.

## Run the Suites

| Command | Coverage |
| --- | --- |
| `npm run typecheck` and `npm test` | TypeScript, browser build, and Node tests for analytics, persistence, retries, chat, and telemetry |
| `npm run eval` | Named agent tests against the real chat endpoint, with a fixture model for provider-dependent cases |
| `npm run test:ui` | Focused Playwright regressions in Chromium |
| `npm run eval:browser` | Full browser suite with an isolated embedded PostgreSQL database and fixture model |
| `npm run eval:live` | Single-request cases against the configured model, with timings and model-call counts |
| `npm run eval:followups` | Multi-turn cases against the configured model, with an isolated synthetic database for each case |
| `npm run eval:langfuse` | Run and publish the backend regression baseline to the configured Langfuse project |

Install Chromium with `npx playwright install chromium`. The browser suites can use an installed Chrome with `SPHERE_BROWSER_CHANNEL=chrome`. GitHub runs the type, build, and Node check on pull requests and pushes to `main`. The **Playwright UI Regression** workflow is available by manual dispatch.

The live suites use the provider configured in `.env` and report structured results locally. Select a case with `npm run eval:live -- concentration` or `npm run eval:followups -- return-to-first-comparison`. Set both Langfuse project keys and opt in with `SPHERE_REPORT_TO_LANGFUSE=1` to publish verdict metadata from `npm run eval:browser` or `npm run eval:live`. The multi-turn suite reports locally.

Set `SPHERE_DEBUG_TRACE_IDS=1` in development to correlate a response’s **Activity** trace ID with its local OTLP metadata or a configured Langfuse project. Set `SPHERE_TRACE_FILE` to change the local path. To forward a previously captured metadata file, use `npm run traces:backfill -- /path/to/traces.jsonl` with Langfuse credentials.

## What Passes

| Area | Evidence |
| --- | --- |
| Confidence and filtering | Scope and confidence appear before answer text. A validated filter matches the expected transaction IDs. A pending clarification or proposed filter leaves the table unchanged. |
| Names and corrections | Ambiguous aliases list real candidates. A correction applies to the intended field, preserves other filters, and is reused in a fresh chat after reload. |
| Conversational scope | Short follow-ups preserve applicable scope. Older results remain retrievable in the current chat. A reference to another chat can retrieve it within the same browser session. |
| Meaning and retractions | The inferred meaning appears in the reply when a familiar term is used in an unfamiliar way. A standalone retraction is acknowledged without starting a sales action. |
| Analytics and evidence | Counts, revenue, medians, rankings, percentiles, shares, and period comparisons match independent fixture calculations. Links preserve the stated scope. Mixed requests receive any calculable result and a specific limitation. |
| Boundaries and recovery | Reject invented catalog values and oversized plans. Preserve validated draft updates during recovery, and use the computed sales result if its model explanation fails. |
| Transaction entry | The direct page and chat entry lead to the same form. Chat and manual edits update one draft. A save requires the form button or explicit approval of the reviewed draft. The shortcut form still saves manually after a provider failure. |
| Recorded changes | Approval applies only to the reviewed edit, deletion, or undo. An outdated review is rejected. A successful reversal appends an audit event. |
| Drift and reconnect | A qualifying sale delivers an unsolicited alert to an existing chat, with both averages, the threshold, and a link to the exact sale. A reconnect receives current sales and a restart preserves saved alerts. |
| Trace privacy | Linked spans report allowlisted metadata. Raw prompts, customer names, browser identifiers, attachments, and credentials are absent from exports. |

The [browser acceptance cases](../e2e/julie-requirements.spec.js), [composition prompts](../test-support/composition-cases.js), and [multi-turn cases](../test-support/follow-up-cases.js) exercise these behaviors.

## Adding a Regression

Reproduce the issue through the same application entry point with synthetic records. Assert the interpreted scope, exact figures or matching records, and durable state changes. Use fixed clocks when timing affects the answer. When comparing providers or prompt changes, keep the fixture fixed and record separately written cases to check whether the behavior generalizes. Compare deterministic and live runs separately and report provider failures as unavailable measurements. The [design](AGENT_DESIGN.md) describes the execution and trace boundaries.
