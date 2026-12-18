import { createChat } from './chat.ts';
import { createChatLayout } from './chat-layout.ts';
import { createDashboard } from './dashboard.ts';
import { enableDashboardResizing } from './panel-layout.ts';
import { enableDashboardOrdering } from './panel-order.ts';
import { bindContextSource, type ContextDrop, type DragContext } from './context-drag.ts';
import { createAtmosphere } from './atmosphere.ts';
import { createTour } from './tour.ts';
import { installTooltips } from './tooltips.ts';
import { api, icon, requireElement } from './ui.ts';
import { applyDashboardUpdate, type DashboardInsight, type DashboardSnapshot, type DashboardUpdate } from '../shared/dashboard-data.ts';

for (const element of document.querySelectorAll<HTMLElement>('[data-icon]')) element.innerHTML = icon(element.dataset.icon ?? '');
installTooltips();

if (location.pathname === '/chat') {
  requireElement('#overview-page').hidden = true;
  requireElement('#open-assistant').hidden = true;
}

const dashboard = createDashboard();
const chatReady = createChat(dashboard);
enableDashboardResizing();
const panels = enableDashboardOrdering(requireElement('#dashboard-content'));
createAtmosphere();

let attachContext: ((context: ContextDrop) => void) | undefined;
document.addEventListener('salesroom:ask-about', event => {
  if (!(event instanceof CustomEvent)) return;
  const detail = event.detail as ContextDrop;
  if (attachContext) attachContext(detail);
  else void chatReady.then(() => attachContext?.(detail));
});

const connection = requireElement('#connection');
const simulation = requireElement<HTMLButtonElement>('#simulation-toggle');
const confirmation = requireElement<HTMLDialogElement>('#simulation-confirmation');
let running = false;
let changingSimulation = false;

function showSimulation(value: boolean) {
  running = value;
  simulation.disabled = changingSimulation;
  simulation.setAttribute('aria-pressed', String(running));
  const label = running ? 'Pause simulation' : 'Simulate sales';
  simulation.setAttribute('aria-label', label);
  simulation.dataset.tooltip = label;
  if (running) simulation.removeAttribute('aria-haspopup');
  else simulation.setAttribute('aria-haspopup', 'dialog');
  const symbol = simulation.firstElementChild;
  if (symbol) symbol.innerHTML = icon(running ? 'pause' : 'play');
  if (running && confirmation.open) confirmation.close();
}

async function changeSimulation(value: boolean) {
  if (changingSimulation) return;
  changingSimulation = true;
  simulation.disabled = true;
  const status = requireElement('#simulation-status');
  try {
    const state = await api<{ running: boolean }>('/api/simulation', { running: value });
    showSimulation(state.running);
    status.textContent = running ? 'Sale simulation started.' : 'Sale simulation paused.';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'The simulation could not be changed.';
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

let currentSnapshot: DashboardSnapshot | undefined;
let initialInsights: DashboardInsight[] | undefined;
let newestInsights: DashboardInsight[] | undefined;
let showInsights: ((insights: DashboardInsight[], live: boolean) => void) | undefined;

function receiveSnapshot(snapshot: DashboardSnapshot, transactionChanged: boolean, insightsChanged: boolean) {
  const previous = currentSnapshot;
  currentSnapshot = snapshot;
  if (transactionChanged || previous?.asOf.slice(0, 10) !== snapshot.asOf.slice(0, 10)) dashboard.update(snapshot);
  if (transactionChanged) document.dispatchEvent(new Event('salesroom:transactions-updated'));
  showSimulation(snapshot.simulationRunning);
  if (insightsChanged) {
    if (showInsights) showInsights(snapshot.insights, Boolean(previous));
    else {
      initialInsights ??= snapshot.insights;
      newestInsights = snapshot.insights;
    }
  }
  connection.hidden = true;
}

function connectDashboard() {
  const events = new EventSource('/api/events');
  events.addEventListener('snapshot', event => {
    receiveSnapshot(JSON.parse(event.data) as DashboardSnapshot, true, true);
  });
  events.addEventListener('update', event => {
    const update = JSON.parse(event.data) as DashboardUpdate;
    const updated = currentSnapshot && applyDashboardUpdate(currentSnapshot, update);
    if (!updated) {
      connection.hidden = false;
      events.close();
      connectDashboard();
      return;
    }
    if (updated === currentSnapshot) return;
    receiveSnapshot(updated, Boolean(update.transaction), Boolean(update.insights));
  });
  events.addEventListener('error', () => { connection.hidden = false; });
}
connectDashboard();

const chat = await chatReady;
const layout = createChatLayout(chat, dashboard);
attachContext = ({ dropPoint, fullChat, ...context }) => {
  layout.revealChat(fullChat);
  chat.attach(context, dropPoint);
};
function componentContext(target: Element): DragContext | null {
  if (target.closest('#assistant')) return chat.contextFor(target);
  if (target.closest('input, select, textarea, .select-trigger, #open-assistant, [data-resize-edge], [data-panel-resize], #reset-panel-order, #globe, #earth')) return null;
  const panel = panels.contextFor(target);
  if (panel) return panel;
  const topic = target.closest<HTMLElement>('[data-help-topic], [data-context-topic]');
  if (!topic) return null;
  const component = target.closest('button, a, label, th, h1, h2, output') ?? topic;
  if (!topic.contains(component) || component.matches('.assistant-header, .assistant-title')) return null;
  const help = topic.dataset.helpTopic || topic.dataset.contextTopic;
  if (!help) return null;
  const label = (component.getAttribute('aria-label') ||
    (component.matches('label') && component.querySelector(':scope > span:first-child')?.textContent) ||
    component.textContent || '').trim();
  return { question: 'Tell me', scope: ` about ${help}`, label: label.length <= 72 && label ? label : help, icon: 'help' };
}
bindContextSource(document, componentContext, attachContext, { touch: true, alternateDrop: panels.startDrag });

createTour(layout);

showInsights = (insights, live) => layout.showInsights(chat.receiveInsights(insights, live));
if (initialInsights) {
  showInsights(initialInsights, false);
  if (newestInsights && newestInsights !== initialInsights) showInsights(newestInsights, true);
  initialInsights = newestInsights = undefined;
}
