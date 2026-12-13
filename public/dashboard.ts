import { getStored, putStored, requireElement } from './ui.ts';
import { createChart, type ChartSnapshot } from './chart.tsx';
import { createRegionNavigator } from './regions.tsx';
import { mountTransactionTable, transactionTablePreview } from './transaction-table.tsx';
import { marketByName } from '../shared/markets.ts';
import { transactionViewFilters, type TransactionFilters } from '../shared/filters.ts';

import type { ContextDrop } from './context-drag.ts';

type ChatReturn = 'new' | 'used' | null;
const geographicKeys: readonly string[] = ['continent', 'country', 'region'];
const withoutGeography = (filters: TransactionFilters) => Object.fromEntries(Object.entries(filters).filter(([key]) => !geographicKeys.includes(key)));

function geographicFilters({ continent, country = '', region }: TransactionFilters) {
  return {
    ...(continent && continent !== marketByName.get(country)?.continent && { continent }),
    ...(country && { country }),
    ...(region && { region }),
  };
}

export function createDashboard() {
  let latest: ChartSnapshot | null = null;
  let tableAvailable = false;
  const layout = requireElement('#dashboard-content');
  const metricsPanel = requireElement('[data-layout-row]:has(#metrics)');
  const chartPanel = requireElement('[data-layout-row]:has(#revenue-plot)');
  const tablePanel = requireElement('#transactions');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function showPanel(panel: HTMLElement) {
    panel.removeAttribute('data-pending');
    panel.inert = false;
    if (!reducedMotion.matches) panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
  }
  const linkedFilters = location.pathname === '/' ? transactionViewFilters(location.search) : null;
  let filters = linkedFilters ?? getStored<TransactionFilters>(sessionStorage, 'salesroom.filters', {});
  let filteredByJulie = false;
  let chatReturn: ChatReturn = null;
  const askAbout = (detail: ContextDrop) => document.dispatchEvent(new CustomEvent('salesroom:ask-about', { detail }));
  const tableView = () => ({ rows: tableAvailable ? latest?.transactions ?? null : null, filters, filteredByJulie, chatReturn });
  const renderTable = mountTransactionTable(requireElement('#transaction-table'), {
    onFilter: setFilters,
    onAsk: askAbout,
    onReturnToChat: () => tablePanel.dispatchEvent(new Event('salesroom:return-to-chat')),
    onReady() {
      showPanel(tablePanel);
      layout.setAttribute('aria-busy', 'false');
      requireElement('#sales-loading-status').textContent = 'Sales loaded.';
      document.dispatchEvent(new Event('salesroom:overview-ready'));
    },
  }, tableView());

  function setFilters(next: TransactionFilters, syncGeography = true, source = 'manual') {
    const preceding = filters;
    filters = { ...withoutGeography(next), ...geographicFilters(next) };
    const geographicChange = geographicKeys.some(key => filters[key as keyof TransactionFilters] !== preceding[key as keyof TransactionFilters]);
    filteredByJulie = source === 'chat';
    if (source === 'manual' && Object.keys({ ...preceding, ...filters }).some(key => filters[key as keyof TransactionFilters] !== preceding[key as keyof TransactionFilters])) {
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
    onFilter(next: TransactionFilters) {
      setFilters(next);
      const heading = requireElement('#transactions-heading');
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    },
    onAsk: askAbout,
  });
  function renderUpdates(snapshot: ChartSnapshot) {
    chart.update(snapshot);
    navigator.update(snapshot);
    renderTable(tableView());
  }

  function revealPanels() {
    const metricsSnapshot = latest;
    if (!metricsSnapshot) return;
    const selection = navigator.update(metricsSnapshot, geographicKeys.some(key => filters[key as keyof TransactionFilters]) ? filters : chart.geography());
    chart.setGeography(selection);
    filters = { ...withoutGeography(filters), ...geographicFilters(selection) };
    putStored(sessionStorage, 'salesroom.filters', filters);
    showPanel(metricsPanel);

    requestAnimationFrame(() => {
      const chartSnapshot = latest ?? metricsSnapshot;
      if (chartSnapshot !== metricsSnapshot) navigator.update(chartSnapshot);
      chart.update(chartSnapshot);
      showPanel(chartPanel);

      requestAnimationFrame(() => {
        tableAvailable = true;
        if (latest && latest !== chartSnapshot) renderUpdates(latest);
        else renderTable(tableView());
      });
    });
  }

  return {
    restoreFilters: (next: TransactionFilters) => setFilters(next, true, 'link'),
    setChatReturn(state: ChatReturn) {
      if (state === chatReturn) return;
      chatReturn = state;
      renderTable(tableView());
    },
    previewTransactions: (filters: TransactionFilters) => transactionTablePreview(latest?.transactions ?? null, filters),
    applyChatFilters(next: TransactionFilters) {
      const filtered = Boolean(Object.keys(filters).length || Object.keys(next).length);
      setFilters(next, true, filtered ? 'chat' : 'link');
      return filtered;
    },
    hasFilters: () => Object.keys(filters).length > 0,
    update(snapshot: ChartSnapshot) {
      const first = !latest;
      latest = snapshot;
      if (tableAvailable) renderUpdates(snapshot);
      else if (first) requestAnimationFrame(revealPanels);
    },
  };
}
