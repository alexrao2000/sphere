# Verify Sphere locally

## Quick browser demo

Start from this repository with Node 24 or later.

```sh
npm ci
cp .env.example .env
# Set OPENAI_API_KEY in .env.
npm run dev
```

Alternatively run `MODEL_PROVIDER=claude-cli npm run dev` with an authenticated Claude Code CLI. On first startup, wait for “Sphere is ready” and open [the dashboard](http://127.0.0.1:4310). Expect six metrics, varied weekly bars, a transaction table, and a tour pointing at the globe.

### Dashboard and layout

1. Advance through the tour. Check that each callout points to a new control and that the page scrolls when a control is out of view. Open **Quick tour** in the header to start it again.
2. Drag Earth sideways and vertically. The drag hint disappears after the first drag and returns on reload. Click a country pin twice to apply and clear the filter. Select it again and rotate away to see the country stay active. Choose a different continent to clear the country. Select the U.S. pin, then click **West** on the globe. Check that the chart and table show U.S. West deals. Rotate Earth away and back to verify that the controls follow the pin and that West stays selected. Click **West** again to restore all U.S. deals. In **Activity**, search for a country in the menu and select it using the keyboard. Save a transaction for a country without revenue and check that it gets a globe pin.
   Change the chart’s **Currency** from USD to EUR and check the axis and point readout. Switch to **Scatter**, find a client, and open the transactions behind one of its dates. Switch the x-axis to **Transactions** to compare company totals. Choose **Pie** and group by **Client** or **Sales Rep**. Switch to **Bar** and group by **Client** to see a bar for each company.
3. Hover over a continent or action icon to see its full label. Tab through the same controls to check keyboard tooltips. Drop a country pin, chart point, transaction cell, or **Simulate sales** into the chat launcher. Drag a chart dropdown by its grip or click the grip to attach the selected value. Check that a labeled chip appears inside the composer at the drop point or cursor. Send it with text on both sides and confirm it stays inline. Drag across a reply to select its text.
4. Drag the launcher and open chat. Move the floating panel by its header, resize it from the upper-left corner, and close it. The launcher returns at the new position after the close animation. On a wide window, dock it alongside the chart and check that the chart and chat share a row and the transaction table keeps its width. Hover near the header to reveal the tabs, then switch to Chat and back. Scroll down to check that the header leaves the viewport. Switching between Overview and Chat preserves the draft.
5. Rotate the Pacific into view and verify that there is no dashed texture seam or star drawn over the globe. Turn off **Background effects** from the header. The Earth disappears and the region buttons and chart settings still work. At a narrow browser width, confirm each metric amount stays on one line. Check that chart and transaction form dropdowns keep their text and chevrons vertically centered.

### Assistant and live updates

1. Open the chat icon in the bottom right. Drag the popover's upper-left grip and check that you can still use the dashboard. Type a draft, click **Expand to full chat**, then click **Return to chat popover**. Check that the draft and popover size are preserved. Ask “Show me John’s deals in the West.” Expect **Low confidence** and two names. Expand the **Thought for** label above her reply to see which match was ambiguous. Choose **John Doe**, select **View transactions**, and check for **Rep · John Doe** and **Region · West**.
2. Reopen the conversation and say “No, I meant John Smith not John Doe.” Expect the same region, the new rep, and a message confirming the saved preference. Expand its **Thought for** label to see the saved correction. Reload, ask the original question, and expect John Smith without a choice. Ask for John Doe by full name to verify that an explicit name takes precedence.
3. Ask “Average deal size in West in USD,” then “Only those over $20k” and “What about East?” Check that the amount filter carries over and East replaces West. Open the first reply’s **View transactions** link to check that it still opens West. Scroll back to the top, then ask for John Smith’s West deals in the popover. Check that the table scrolls into view and says **Filtered by Julie**.
4. Open a second tab to the same URL. Open a new chat and choose the first suggestion, **I’d like to log a new transaction.** Julie adds a form message without a copy action. Cancel it and send “Cypress Review Labs just struck a deal with us in West. Could you add that in?” Check that the draft includes the customer and territory and waits for review.
5. Enter **Cypress Review Labs**, **500000**, **USD**, **West**, and **John Smith**, then save. Expect a saved receipt in chat. In the first tab, expect the count to increase by one, the new row to appear with the existing filters, and a badge on the chat icon. Open the icon to read the **Live insight** with the prior and new West USD averages. Reload the first tab to confirm the alert is retained.
6. Open another form and try an amount with three decimal places. Expect an inline validation error and no new row. Cancel the form.
7. Choose **New chat** and send “Hi.” Expect “Hey! What can I help you with?” Choose another **New chat** and reopen **Greeting with Julie** from History. Ask for total revenue and check that the title becomes **Total revenue**.
8. Attach a small CSV using the paperclip. Check that its filename appears as a removable chip. Send it on its own for an excerpt, or ask a question about it with a configured provider.
9. Ask “What does this platform do?” Expect Julie to describe Sphere’s main features without a confidence badge.
10. Open **Simulate sales** and choose **Cancel** to leave the simulator paused. Open it again, choose **Start simulation**, then use the pause button to stop it directly.

## Automated checks

```sh
npm test
npm run eval
```

The assistant evals run against the actual chat endpoint with a model double that counts provider calls. They compare totals, counts, averages, largest deals, recent rows, and empty results with fixture data. Cases combine metrics with country, rep, currency, amount, and calendar filters and check that unsupported forecasts, groupings, and comparisons receive guidance. They cover everyday conversation, requests with greetings, corrections, confirmations, preservation of pending choices, attachment validation, and unsupported or adversarial requests. Greetings and acknowledgments must return the expected short reply with zero model calls and no change to sales state. The cases use Sphere’s data and draw on published task-oriented dialogue categories and evaluation guidance. [Schema-Guided Dialogue](https://github.com/google-research-datasets/dstc8-schema-guided-dialogue) · [OpenAI evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices)

The full suite also checks seeding, transaction persistence and retries, live updates, drift, search and menu placement, and metadata-only OTLP export to local receivers. A separate CLI model run seeded 176 deals in a fresh database with country-specific rosters. The Chat Completions adapter uses a simulated HTTP response. A live Langfuse project requires credentials.

### Browser regressions

Install Chromium once with `npx playwright install chromium`, then run `npm run eval:browser`. The browser suite starts Sphere with an in-memory database and a fixture model on port 4315. It checks the moving tab star, scrolling wordmark, searchable dropdown alignment, country selection during globe rotation, the one-drag hint, Julie's compact landing and history, file chips and tool forms, split-view geometry, the tutorial focus, component drag-and-drop, and phone-width metrics.

Turn chat feedback into named regression cases with synthetic customers and fixture data. Assert the interpretation, what Julie shows, and any state change. Cover layout and transactions that span multiple tabs in the browser suite.

### Langfuse baseline

Set `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` in `.env`. If your project uses a regional host or self-hosted installation, also set `LANGFUSE_BASE_URL`. Run the exports when reviewing a baseline:

```sh
npm run eval:langfuse
SPHERE_REPORT_TO_LANGFUSE=1 npm run eval:browser
```

Find the backend and browser experiment runs in Langfuse under the `regression` environment. The backend export includes agent cases, seeding, live updates, and drift. Each completed case has its own trace, duration, and Boolean `regression_pass` score. The test cases stay in Git and use stable IDs across runs. Exports contain case names and verdicts. The regular test commands run locally. Production chat traces carry outcomes, confidence, learned-correction flags, and attachment counts. [Langfuse experiment spans](https://langfuse.com/integrations/native/opentelemetry/experiments) · [Langfuse custom scores](https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk)

## API and state checks

The examples use `jq` to display complete JSON with color. The timestamp and data vary.

```sh
curl -fsS http://127.0.0.1:4310/api/catalog | jq -C .
curl -fsS http://127.0.0.1:4310/api/snapshot | jq -C .
curl -sS -o /tmp/salesroom-invalid.json -w '%{http_code}\n' \
  -H 'Content-Type: application/json' \
  -d '{"id":"00000000-0000-4000-8000-000000000001","customer":"Cypress Review Labs","amount":"1.005","currency":"USD","region":"West","rep":"John Smith"}' \
  http://127.0.0.1:4310/api/transactions
jq -C . /tmp/salesroom-invalid.json
```

The last request should return 400 with an amount validation message.

Stop the app with Ctrl+C. To run the seed again without changing the original database, start with a new path.

```sh
DATABASE_PATH=".data/demo-$(date +%s).sqlite" npm run dev
```

A new database requires a configured model. If generation fails, the process exits and the next startup retries with the same path. An existing database can start without provider access. To verify, restart with the same database and unset model configuration, then repeat the query from the same browser.
