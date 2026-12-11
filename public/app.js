import { createChat } from './chat.js';
import { createChatLayout } from './chat-layout.js';
import { createDashboard } from './dashboard.js';
import { bindContextSource } from './context-drag.js';
import { createAtmosphere } from './atmosphere.js';
import { createTour } from './tour.js';
import { api, byId, icon } from './ui.js';

for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);

const dashboard = createDashboard();
const chat = createChat(dashboard);
const layout = createChatLayout(chat);
const askAbout = context => {
  layout.revealChat();
  chat.prefill(context);
};
document.addEventListener('salesroom:ask-about', event => askAbout(event.detail));
for (const control of document.querySelectorAll('[data-help-topic]')) {
  bindContextSource(control, () => ({ question: 'Tell me', scope: ` about ${control.dataset.helpTopic}` }), askAbout);
}

createAtmosphere();
createTour(layout);

const connection = byId('connection');
const simulation = byId('simulation-toggle');
let running = false;
let changingSimulation = false;

function showSimulation(value) {
  running = value;
  simulation.disabled = changingSimulation;
  simulation.setAttribute('aria-pressed', String(running));
  simulation.firstElementChild.innerHTML = icon(running ? 'pause' : 'play');
  simulation.lastElementChild.textContent = running ? 'Pause simulation' : 'Simulate sales';
}

simulation.addEventListener('click', async () => {
  changingSimulation = true;
  simulation.disabled = true;
  const status = byId('simulation-status');
  try {
    const state = await api('/api/simulation', { running: !running });
    showSimulation(state.running);
    status.textContent = running ? 'Sale simulation started.' : 'Sale simulation paused.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    changingSimulation = false;
    simulation.disabled = false;
  }
});

const events = new EventSource('/api/events');
events.addEventListener('snapshot', event => {
  const snapshot = JSON.parse(event.data);
  dashboard.update(snapshot);
  showSimulation(snapshot.simulationRunning === true);
  layout.showInsights(chat.receiveInsights(snapshot.insights));
  connection.hidden = true;
});
events.addEventListener('error', () => {
  connection.hidden = false;
});
