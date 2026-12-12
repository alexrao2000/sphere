import { createChat } from './chat.js';
import { createChatLayout } from './chat-layout.js';
import { createDashboard } from './dashboard.js';
import { bindContextSource } from './context-drag.js';
import { createAtmosphere } from './atmosphere.js';
import { createTour } from './tour.js';
import { installTooltips } from './tooltips.js';
import { api, byId, icon } from './ui.js';

for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);
installTooltips();

const dashboard = createDashboard();
const chat = createChat(dashboard);
const layout = createChatLayout(chat, dashboard);
const askAbout = ({ dropPoint, ...context }) => {
  layout.revealChat();
  chat.attach(context, dropPoint);
};
document.addEventListener('salesroom:ask-about', event => askAbout(event.detail));
function componentContext(target) {
  if (target.closest('input, select, textarea, #assistant, #open-assistant, #resize-assistant, #globe, #earth')) return null;
  const topic = target.closest('[data-help-topic], [data-context-topic]');
  if (!topic) return null;
  const component = target.closest('button, a, label, th, h1, h2, output') ?? topic;
  if (!topic.contains(component) || component.matches('.assistant-header, .assistant-title')) return null;
  const help = topic.dataset.helpTopic || topic.dataset.contextTopic;
  const label = (component.dataset.attachControl || component.getAttribute('aria-label') ||
    (component.matches('label') && component.querySelector(':scope > span:first-child')?.textContent) ||
    component.textContent).trim();
  return { question: 'Tell me', scope: ` about ${help}`, label: label.length <= 72 && label ? label : help, icon: 'help' };
}
bindContextSource(document, componentContext, askAbout, { touch: true });
document.addEventListener('click', event => {
  if (event.target.closest('[data-attach-control]')) askAbout(componentContext(event.target));
});

createAtmosphere();
createTour(layout);

const connection = byId('connection');
const simulation = byId('simulation-toggle');
const confirmation = byId('simulation-confirmation');
let running = false;
let changingSimulation = false;

function showSimulation(value) {
  running = value;
  simulation.disabled = changingSimulation;
  simulation.setAttribute('aria-pressed', String(running));
  const label = running ? 'Pause simulation' : 'Simulate sales';
  simulation.setAttribute('aria-label', label);
  simulation.dataset.tooltip = label;
  if (running) simulation.removeAttribute('aria-haspopup');
  else simulation.setAttribute('aria-haspopup', 'dialog');
  simulation.firstElementChild.innerHTML = icon(running ? 'pause' : 'play');
  if (running && confirmation.open) confirmation.close();
}

async function changeSimulation(value) {
  if (changingSimulation) return;
  changingSimulation = true;
  simulation.disabled = true;
  const status = byId('simulation-status');
  try {
    const state = await api('/api/simulation', { running: value });
    showSimulation(state.running);
    status.textContent = running ? 'Sale simulation started.' : 'Sale simulation paused.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    changingSimulation = false;
    simulation.disabled = false;
    if (document.activeElement === document.body) simulation.focus({ preventScroll: true });
  }
}

simulation.addEventListener('click', () => {
  if (running) void changeSimulation(false);
  else if (!confirmation.open) {
    confirmation.returnValue = '';
    confirmation.showModal();
  }
});
confirmation.addEventListener('close', () => {
  if (confirmation.returnValue === 'start' && !running) void changeSimulation(true);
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
