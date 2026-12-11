# Verify Salesroom locally

## Quick browser demo

Start from this repository with Node 24 or later.

```sh
npm ci
cp .env.example .env
# Set OPENAI_API_KEY in .env.
npm run dev
```

Alternatively run `MODEL_PROVIDER=claude-cli npm run dev` with an authenticated Claude Code CLI. On first startup, wait for “Salesroom is ready” and open [the dashboard](http://127.0.0.1:4310). Expect six metrics, varied weekly bars, a transaction table, and a tour pointing at the globe.

### Dashboard and layout

1. Advance through the tour. Check that each callout points to a new control and that the page scrolls when a control is out of view. Open **Quick tour** in the header to start it again.
2. Drag the globe left, then swipe the metrics rail or use its arrow buttons. Expect the selected region, metrics, and chart to change together. Switch to **Line** or **Table**, then change the metric, period, and grouping. The chosen controls stay selected as you browse regions.
3. Drag **Simulate sales** into the closed chat launcher and send the drafted question. Expect an explanation with the simulation cadence. Click **Simulate sales** separately and watch the transaction count change. Pause it. Drag a chart point or select it and use **Ask chat** to draft a scoped question.
4. Move the floating chat by its header, resize it from the upper-left corner, and close it. The launcher returns after the close animation. On a wide window, dock it alongside the chart and check that the chart and chat share a row and the transaction table keeps its width. Switch to the full Chat tab and back. The top bar stays aligned and the conversation preserves its draft.
5. Turn off **Background effects** from the header. The artwork and globe disappear. The region buttons and chart settings still work. At a narrow browser width, confirm the amount on each metric stays on one line.

### Assistant and live updates

1. Open the chat icon in the bottom right. Drag the popover's upper-left grip and check that you can still use the dashboard. Type a draft, click **Expand to full chat**, then click **Return to chat popover**. Check that the draft and popover size are preserved. Ask “Show me John’s deals in the West.” Expect **Low confidence** and two names. Choose **John Doe**, select **View transactions**, and check for **Rep · John Doe** and **Region · West**.
2. Reopen the conversation and say “No, I meant John Smith not John Doe.” Expect the same region, the new rep, and a message confirming the saved preference. Reload, ask the original question, and expect John Smith without a choice. Ask for John Doe by full name to verify that an explicit name takes precedence.
3. Ask “Average deal size in West in USD” and check for a numeric answer and West and USD filters. Reapply John Smith and West, then select **View transactions** before the live test.
4. Open a second tab to the same URL. Click **New transaction** and check that the address stays the same and an assistant reply contains the form. Cancel it, then ask “Can you help me log a new transaction?” to open the form through chat.
5. Enter **Cypress Review Labs**, **500000**, **USD**, **West**, and **John Smith**, then save. Expect a saved receipt in chat. In the first tab, expect the count to increase by one, the new row to appear with the existing filters, and a badge on the chat icon. Open the icon to read the **Live insight** with the prior and new West USD averages. Reload the first tab to confirm the alert is retained.
6. Open another form and try an amount with three decimal places. Expect an inline validation error and no new row. Cancel the form.

## Automated checks

```sh
npm test
npm run eval
```

On Node 26, all 41 tests passed, including 26 named assistant cases. The suite includes model doubles, seed failure and restart, transaction validation and retries, persistent corrections, date and currency boundaries, ambiguity and unsupported queries, feature handoffs, report math, simultaneous SSE clients, simulation pause, drift, Markdown closure, and metadata-only OTLP exports to local receivers. A separate CLI model run seeded 156 transactions in a fresh database. The Chat Completions adapter uses a simulated HTTP response. A live Langfuse project requires credentials.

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
