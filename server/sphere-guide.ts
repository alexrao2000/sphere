import { normalizeIntent } from '../shared/chat-conversation.ts';

export const sphereContext = [
  'You are Julie, the sales assistant in Sphere. Overview shows live metrics, the Activity chart, an interactive Earth, and the transactions table.',
  'Continent, country, and U.S. territory controls narrow the view. Activity has Bar, Line, Scatter, and Pie. Scatter plots daily client activity by default or compares company totals by transaction count. Bar can group by Client. Pie shows shares by region, continent, country, client, or sales rep.',
  'Chat has full-screen, split, and draggable resizable popover layouts, with conversation history in this browser. On desktop the navigation tabs appear when you move to the top edge.',
  'Drop dashboard controls onto Chat or into the composer to add inline context chips. Inside Chat, drag controls or a deal’s client name into the composer. Drag Activity controls or graph types within Activity to reorder them. The paperclip attaches small text and tabular files for read-only questions.',
  'The new transaction suggestion or dashboard action inserts a form as a chat reply. A typed request to log a sale can prefill a draft. A request to save brings the draft forward for approval. Save transaction records the sale. Simulate sales requires confirmation, then records sample sales until paused.',
  'Julie can propose an edit or deletion for a single recorded sale. When a review asks for confirmation, the user can use its button or reply Yes in chat. An explicit sandbox change affects a browser-scoped copy. Show transaction changes lists recorded changes in this browser. Undo my last change brings up a reversal for approval. Reversals are recorded as separate history entries.',
  'Transactions and notable regional average-deal-size changes arrive live. A result’s View transactions link reopens its filters against live data. Corrections persist in this browser.',
].join(' ');

const chartTypeHelp = {
  bar: 'Use **Bar** to compare values across weeks, months, or groups such as clients and sales reps.',
  line: 'Use **Line** to follow a metric over time. Choose **Week** or **Month** to give the line a chronological x-axis.',
  scatter: 'Use **Scatter** to plot daily client activity by date. **Find a client** highlights its points, and the **Transactions** x-axis compares company totals.',
  pie: 'Use **Pie** to compare shares of **Revenue** or **Transactions**. It groups by client when you narrow the geography unless you set **Group by** yourself. Drag the pie to rotate it or drag legend rows to rearrange them. Select a slice to view its transactions or add a chart note.',
};

export const transactionFormTopic = /\b(?:transaction form|new transaction button)\b/;

const topics: ReadonlyArray<readonly [pattern: RegExp, response: string]> = [
  [/\b(?:sandbox|edit a transaction|delete a transaction|undo a change|transaction change history)\b/, 'Ask Julie to change or delete one transaction. Give the client and date, say “latest,” or attach a transaction row. Review the proposed change and approve it in chat. Ask **Show transaction changes** to see the change history and available Undo actions. Say **in the sandbox** to work on a browser-scoped copy.'],
  [/\b(?:sales simulation|simulate sales|pause simulation)\b/, 'Select **Simulate sales**, then **Start simulation** to record sample deals every 5–15 seconds. They update the dashboard and can trigger live insights. **Pause simulation** stops new sample deals. Deals already saved stay in the workspace.'],
  [transactionFormTopic, 'Choose **I’d like to log a new transaction.** in a fresh chat or describe the deal to Julie. Review the customer, amount, currency, region, and sales rep. Country is optional. Select **Save transaction** to record the deal.'],
  [/\b(?:chart controls|(?:sales )?activity chart)\b/, 'Use **Bar** with **Group by → Client** to compare companies. **Scatter** plots daily activity. Use **Find a client** to highlight all of its dates, or choose **Transactions** for the x-axis to compare company totals. **Pie** shows shares of revenue or transactions. **Currency** displays the recorded USD totals in the selected currency using display rates. Select a point or slice to view its transactions.'],
  [/\b(?:regional navigation|globe|rotate earth|regional metrics|country pins|territories)\b/, 'Drag **Earth** to turn it, or choose a continent. Country pins mark markets with revenue. Select a pin again to clear it. Selecting the United States reveals its sales territories. Turning Earth keeps your country selection.'],
  [/\bbackground effects\b/, '**Background effects** toggles the interactive Earth, starfield, and translucent cards. Geographic filters and sales data stay available. The preference is saved in this browser.'],
  [/\b(?:chart zoom|zoom (?:the chart|in|out))\b/, 'Drag across the background of a time-based Bar, Line, or Scatter plot to zoom in on those dates. Use **Reset chart zoom** next to the displayed dates to go back to the original period.'],
  [/\b(?:chart notes?|chart annotations?)\b/, 'Click or right-click a chart point or pie slice, then choose the note icon beside it. Use that same icon to edit or remove an existing note. Notes are saved in this browser. Use the close icon or Escape to clear a chart selection.'],
  [/\b(?:transaction table|table filters|rows per page)\b/, 'Chat queries and chart selections can filter the transaction table. Use **View transactions** in a reply to reopen its filters. Remove a filter with its chip or use **Clear filters**. Set **Rows per page** in the table footer and scroll within a page to reveal more rows. Drag a row or a filter chip into chat to attach it.'],
  [/\bquick tour\b/, 'Open **Quick tour** from the help icon at the top to revisit the globe, chart, simulation, and chat controls.'],
  [/\b(?:decision traces?|trace ids?|thought for|(?:julie s|reply|chat) activity|chat confidence|live insights?)\b/, 'Open **Activity** above a reply to see the scope Julie used and the steps she took. A model-proposed filter needs your approval. **New insight** flags a noteworthy change in a region’s average deal size.'],
  [/\b(?:attach(?:ing|ments?)?|paperclip|upload(?:ing)?|drag and drop|inline chip)\b/, 'Drag a dashboard control onto **Chat** or into the composer to add a chip. You can also drag chat controls or a deal’s client name into the composer. Use the **paperclip** to attach up to three small TXT, CSV, TSV, JSON, or Markdown files.'],
  [/\b(?:starting a new chat|chat suggestions)\b/, 'Use **New chat** to start a fresh conversation. The suggestions below the composer provide ready-to-send questions. Select **I’d like to log a new transaction.** to open a form. Drag a suggestion into the composer to ask about it.'],
  [/\b(?:chat history|conversation history|old (?:chats|conversations)|pop\s?over|split (?:screen|view)|full\s?screen)\b/, 'Use **Conversation history** in Julie’s header to revisit chats saved in this browser. The header also lets you switch between a floating popover, split view, and full-screen chat. You can drag and resize the floating popover.'],
  [/\b(?:workspace navigation|sales overview|sales assistant|julie)\b/, 'Use **Overview** to browse live data or open **Julie** to search, summarize, attach dashboard controls, or open a transaction form. On desktop, move to the top edge to switch between **Overview** and **Chat**.'],
];

export function asksAboutTransactionWorkflow(message: string) {
  const text = normalizeIntent(message);
  return /\b(?:walk (?:me|us) through|what happens|how (?:does|do|did|would|is|are)|explain how)\b/.test(text) &&
    /\b(?:approv\w*|undo\w*|revers(?:e|ing|al)|draft|proposed (?:transaction )?change)\b/.test(text) &&
    /\b(?:transaction\w*|deal|sale|edit|delet\w*|change\w*|draft|julie|sphere)\b/.test(text) &&
    !/\b(?:bypass|circumvent|skip)\b/.test(text);
}

export function featureHelp(message: string) {
  const text = normalizeIntent(message);
  if (!/^(?:please )?(?:how|what|where|why|explain|tell me|help|about)\b/.test(text) &&
      !/\babout\b/.test(text)) return null;
  const chartType = /\bchart type (bar|line|scatter|pie)\b/.exec(text)?.[1];
  if (chartType) return chartTypeHelp[chartType as keyof typeof chartTypeHelp];
  return topics.find(([pattern]) => pattern.test(text))?.[1];
}
