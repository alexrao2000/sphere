import { byId, getStored, putStored } from './ui.js';
import { createChart } from './chart.js';
import { createRegionNavigator } from './regions.js';
import { mountTransactionTable, transactionTablePreview } from './transaction-table.tsx';
import { marketByName } from '../shared/markets.js';
import { transactionViewFilters } from '../shared/filters.ts';

const geographicKeys = ['continent', 'country', 'region'];
const withoutGeography = filters => Object.fromEntries(Object.entries(filters).filter(([key]) => !geographicKeys.includes(key)));

function geographicFilters({ continent, country, region }) {
  return {
    ...(continent && continent !== marketByName.get(country)?.continent && { continent }),
    ...(country && { country }),
    ...(region && { region }),
  };
}

export function createDashboard() {
  let latest = null;
  let tableAvailable = false;
  const layout = byId('dashboard-content');
  const metricsPanel = byId('metrics').closest('[data-layout-row]');
  const chartPanel = byId('revenue-plot').closest('[data-layout-row]');
  const tablePanel = byId('transactions');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function showPanel(panel) {
    panel.removeAttribute('data-pending');
    panel.inert = false;
    if (!reducedMotion.matches) panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
  }
  const linkedFilters = location.pathname === '/' ? transactionViewFilters(location.search) : null;
  let filters = linkedFilters ?? getStored(sessionStorage, 'salesroom.filters', {});
  let filteredByJulie = false;
  let chatReturn = null;
  const askAbout = detail => document.dispatchEvent(new CustomEvent('salesroom:ask-about', { detail }));
  const tableView = () => ({ rows: tableAvailable ? latest.transactions : null, filters, filteredByJulie, chatReturn });
  const renderTable = mountTransactionTable(byId('transaction-table'), {
    onFilter: setFilters,
    onAsk: askAbout,
    onReturnToChat: () => tablePanel.dispatchEvent(new Event('salesroom:return-to-chat')),
    onReady() {
      showPanel(tablePanel);
      layout.setAttribute('aria-busy', 'false');
      byId('sales-loading-status').textContent = 'Sales loaded.';
      document.dispatchEvent(new Event('salesroom:overview-ready'));
    },
  }, tableView());

  function setFilters(next, syncGeography = true, source = 'manual') {
    const preceding = filters;
    filters = { ...withoutGeography(next), ...geographicFilters(next) };
    const geographicChange = geographicKeys.some(key => filters[key] !== preceding[key]);
    filteredByJulie = source === 'chat';
    if (source === 'manual' && Object.keys({ ...preceding, ...filters }).some(key => filters[key] !== preceding[key])) {
      tablePanel.dispatchEvent(new CustomEvent('salesroom:table-filtered-manually', { detail: filters }));
    }
    if (latest && syncGeography && geographicChange) {
      const selection = navigator.select(filters, 'external');
      if (selection) chart.setGeography(selection);
    }
    putStored(sessionStorage, 'salesroom.filters', filters);
    renderTable(tableView());
  }

  const navigator = createRegionNavigator({
    onChange(selection) {
      chart.setGeography(selection);
      setFilters({ ...withoutGeography(filters), ...geographicFilters(selection) }, false);
    },
    onAsk: askAbout,
  });
  const chart = createChart({
    onGeographyChange: navigator.select,
    onFilter(next) {
      setFilters(next);
      const heading = byId('transactions-heading');
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    },
    onAsk: askAbout,
  });
  function renderUpdates(snapshot) {
    chart.update(snapshot);
    navigator.update(snapshot);
    renderTable(tableView());
  }

  function revealPanels() {
    const metricsSnapshot = latest;
    const selection = navigator.update(metricsSnapshot, geographicKeys.some(key => filters[key]) ? filters : chart.geography());
    chart.setGeography(selection);
    filters = { ...withoutGeography(filters), ...geographicFilters(selection) };
    putStored(sessionStorage, 'salesroom.filters', filters);
    showPanel(metricsPanel);

    requestAnimationFrame(() => {
      const chartSnapshot = latest;
      if (chartSnapshot !== metricsSnapshot) navigator.update(chartSnapshot);
      chart.update(chartSnapshot);
      showPanel(chartPanel);

      requestAnimationFrame(() => {
        tableAvailable = true;
        if (latest !== chartSnapshot) renderUpdates(latest);
        else renderTable(tableView());
      });
    });
  }

  return {
    restoreFilters: next => setFilters(next, true, 'link'),
    setChatReturn(state) {
      if (state === chatReturn) return;
      chatReturn = state;
      renderTable(tableView());
    },
    previewTransactions: filters => transactionTablePreview(latest?.transactions ?? null, filters),
    applyChatFilters(next) {
      const filtered = Boolean(Object.keys(filters).length || Object.keys(next).length);
      setFilters(next, true, filtered ? 'chat' : 'link');
      return filtered;
    },
    hasFilters: () => Object.keys(filters).length > 0,
    update(snapshot) {
      const first = !latest;
      latest = snapshot;
      if (tableAvailable) renderUpdates(snapshot);
      else if (first) requestAnimationFrame(revealPanels);
    },
  };
}
