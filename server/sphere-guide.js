import { normalizeIntent } from '../shared/chat-conversation.js';

export const sphereContext = [
  'You are Julie, the sales assistant in Sphere. Overview shows live metrics, the Activity chart, an interactive Earth, and the transactions table.',
  'Continent, country, and U.S. territory controls narrow the view. Activity has Bar, Line, Scatter, and Pie. Scatter plots daily client activity by default or compares company totals by transaction count. Bar can group by Client. Pie shows shares by region, continent, country, client, or sales rep.',
  'Chat has full-screen, split, and draggable resizable popover layouts, with conversation history in this browser. On desktop the navigation tabs appear when you move to the top edge.',
  'Dragging a dashboard component into chat adds an inline context chip. The paperclip attaches small text and tabular files for read-only questions.',
  'The new transaction suggestion or dashboard action inserts a form as a chat reply. A typed request to log a sale can prefill a draft from the message. Save transaction records the sale. Simulate sales requires confirmation, then records sample sales until paused.',
  'Transactions and notable regional average-deal-size changes arrive live. A result’s View transactions link reopens its filters against live data. Corrections persist in this browser.',
].join(' ');

const topics = [
  [/\b(?:sales simulation|simulate sales|pause simulation)\b/, 'Select **Simulate sales**, then **Start simulation** to record sample deals every 5–15 seconds. They update the dashboard and can trigger live insights. **Pause simulation** stops new sample deals. Deals already saved stay in the workspace.'],
  [/\b(?:transaction form|new transaction button)\b/, 'Choose **I’d like to log a new transaction.** in a fresh chat or describe the deal to Julie. Review the customer, amount, currency, region, and sales rep. Country is optional. Select **Save transaction** to record the deal.'],
  [/\b(?:chart controls|(?:sales )?activity chart)\b/, 'Use **Bar** with **Group by → Client** to compare companies. **Scatter** plots daily activity. Use **Find a client** to highlight all of its dates, or choose **Transactions** for the x-axis to compare company totals. **Pie** shows shares of revenue or transactions. **Currency** converts amounts using fixed demo rates. Select a point or slice to view its transactions.'],
  [/\b(?:regional navigation|globe|rotate earth|regional metrics|country pins|territories)\b/, 'Drag **Earth** to turn it, or choose a continent. Country pins mark markets with revenue. Select a pin again to clear it. Selecting the United States reveals its sales territories. Turning Earth keeps your country selection.'],
  [/\bbackground effects\b/, '**Background effects** toggles the interactive Earth, starfield, and translucent cards. Geographic filters and sales data stay available. The preference is saved in this browser.'],
  [/\b(?:transaction table|table filters)\b/, 'Chat queries and chart selections can filter the transaction table. Use **View transactions** in a reply to reopen its filters. Remove a filter with its chip or use **Clear filters**. Drag a row or a filter chip into chat to attach it.'],
  [/\bquick tour\b/, 'Open **Quick tour** from the help icon at the top to revisit the globe, chart, simulation, and chat controls.'],
  [/\b(?:decision traces?|trace ids?|thought for|chat confidence|live insights?)\b/, 'Expand the **Thought for** label above a reply to see how Julie handled your request. A model-proposed filter needs your approval. **New insight** flags a noteworthy change in a region’s average deal size.'],
  [/\b(?:attach(?:ing|ments?)?|paperclip|upload(?:ing)?|drag and drop|inline chip)\b/, 'Drag a dashboard control into the composer to insert an inline chip. Use the **paperclip** to attach up to three small TXT, CSV, TSV, JSON, or Markdown files and ask about their contents.'],
  [/\b(?:chat history|conversation history|old (?:chats|conversations)|pop\s?over|split (?:screen|view)|full\s?screen)\b/, 'Use **Conversation history** in Julie’s header to revisit chats saved in this browser. The header also lets you switch between a floating popover, split view, and full-screen chat. You can drag and resize the floating popover.'],
  [/\b(?:workspace navigation|sales overview|sales assistant|julie)\b/, 'Use **Overview** to browse live data or open **Julie** to search, summarize, attach dashboard controls, or open a transaction form. On desktop, move to the top edge to switch between **Overview** and **Chat**.'],
];

export function featureHelp(message) {
  const text = normalizeIntent(message);
  if (!/^(?:please )?(?:how|what|where|why|explain|tell me|help|about)\b/.test(text) &&
      !/\babout\b/.test(text)) return null;
  return topics.find(([pattern]) => pattern.test(text))?.[1];
}
