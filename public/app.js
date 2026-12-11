import { createChat } from './chat.js';
import { createDashboard } from './dashboard.js';
import { byId, icon } from './ui.js';

for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);

const dashboard = createDashboard();
const chat = createChat(dashboard);

document.querySelectorAll('[data-open-transaction]').forEach(button => {
  button.addEventListener('click', chat.openTransaction);
});
byId('assistant-jump').addEventListener('click', () => {
  byId('assistant').scrollIntoView({ block: 'start' });
  chat.focus();
});
if (location.pathname === '/transactions/new') chat.openTransaction();

const connection = byId('connection');
const connectionLabel = byId('connection-label');
const events = new EventSource('/api/events');
events.addEventListener('snapshot', event => {
  const snapshot = JSON.parse(event.data);
  dashboard.update(snapshot);
  chat.receiveInsights(snapshot.insights);
  connection.dataset.state = 'live';
  connectionLabel.textContent = 'Live';
});
events.addEventListener('error', () => {
  connection.dataset.state = 'reconnecting';
  connectionLabel.textContent = 'Reconnecting';
});
