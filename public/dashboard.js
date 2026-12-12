import { byId, describeFilters, localDateTime, getStored, icon, money, putStored, safe } from './ui.js';
import { createChart } from './chart.js';
import { bindContextSource } from './context-drag.js';
import { createRegionNavigator } from './regions.js';
import { matchesTransaction } from './filters.js';
import { marketByName } from './markets.js';

const pageSize = 7;
const integer = new Intl.NumberFormat('en-US');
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
  let filters = getStored(sessionStorage, 'salesroom.filters', {});
  let filteredByJulie = false;
  let page = 0;
  let visibleRows = [];
  const askAbout = detail => document.dispatchEvent(new CustomEvent('salesroom:ask-about', { detail }));

  function renderTable() {
    if (!latest) return;
    const activeElement = document.activeElement;
    const activeChipKey = activeElement?.dataset.filterKeys;
    const parts = describeFilters(filters);
    const filtered = latest.transactions.filter(row => matchesTransaction(row, filters));
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    page = Math.min(page, pages - 1);
    const start = page * pageSize;
    const end = Math.min(start + pageSize, filtered.length);
    byId('table-summary').textContent = parts.length
      ? `${integer.format(filtered.length)} matching transactions${filteredByJulie ? ' · Filtered by Julie' : ''}`
      : `${integer.format(filtered.length)} transactions · ${filteredByJulie ? 'Julie cleared the filters' : 'newest first'}`;
    byId('clear-filters').hidden = !parts.length;
    byId('active-filters').hidden = !parts.length;
    byId('active-filters').innerHTML = parts.map(part => `
      <button class="filter-chip ds-focus" type="button" data-filter-keys="${part.keys.join(',')}"
        aria-label="${safe(`Remove filter ${part.label}`)}"><span>${safe(part.label)}</span>${icon('close')}</button>
    `).join('');
    if (activeChipKey) {
      const remainingChip = [...byId('active-filters').children].find(chip => chip.dataset.filterKeys === activeChipKey);
      (remainingChip ?? byId('active-filters').firstElementChild ?? byId('transactions-heading')).focus();
    }
    visibleRows = filtered.slice(start, end);
    byId('transaction-rows').innerHTML = visibleRows.map((row, index) => `
      <tr data-sale-index="${index}">
        <td class="table-date"><time datetime="${safe(row.date)}" title="${safe(row.date)}">${localDateTime(row.date)}</time></td>
        <td class="customer-cell"><button type="button" class="customer-context ds-focus" data-sale-index="${index}" title="Ask chat about ${safe(row.customer)}">${safe(row.customer)}</button></td>
        <td class="numeric amount-cell">${money(row.amountCents, row.currency, 2)} <small>${safe(row.currency)}</small></td>
        <td><span class="region-tag" data-region="${safe(row.region)}">${safe(row.region)}</span> <small>${safe(row.country ?? '')}</small></td>
        <td class="rep-cell">${safe(row.rep)}</td>
      </tr>
    `).join('') || '<tr><td class="empty-table" colspan="5">No transactions match these filters.</td></tr>';
    byId('page-count').textContent = filtered.length ? `${start + 1}–${end} of ${integer.format(filtered.length)}` : '0 transactions';
    byId('previous-page').disabled = page === 0;
    byId('next-page').disabled = page >= pages - 1;
  }

  function setFilters(next, syncGeography = true, fromJulie = false) {
    const geographicChange = geographicKeys.some(key => (next[key] || '') !== (filters[key] || ''));
    filters = { ...withoutGeography(next), ...geographicFilters(next) };
    filteredByJulie = fromJulie;
    if (latest && syncGeography && geographicChange) {
      const selection = navigator.select(filters, 'external');
      if (selection) chart.setGeography(selection);
    }
    page = 0;
    putStored(sessionStorage, 'salesroom.filters', filters);
    renderTable();
  }

  byId('previous-page').addEventListener('click', () => { page -= 1; renderTable(); });
  byId('next-page').addEventListener('click', () => { page += 1; renderTable(); });
  byId('transactions-heading').tabIndex = -1;
  byId('clear-filters').addEventListener('click', () => {
    setFilters({});
    byId('transactions-heading').focus();
  });
  byId('active-filters').addEventListener('click', event => {
    const button = event.target.closest('button[data-filter-keys]');
    if (!button) return;
    const keys = button.dataset.filterKeys.split(',');
    setFilters(Object.fromEntries(Object.entries(filters).filter(([key]) => !keys.includes(key))));
  });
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
      heading.scrollIntoView({ block: 'start' });
    },
    onAsk: askAbout,
  });
  const table = byId('transaction-rows');
  function saleContext(target, includeDate = true) {
    const row = visibleRows[Number(target.closest('tr[data-sale-index]')?.dataset.saleIndex)];
    if (!row) return null;
    const label = target.closest('td:not(.customer-cell)')?.textContent.trim() || row.customer;
    return {
      question: 'Show transactions', scope: ` for ${row.customer} in ${row.region}${includeDate ? ` on ${row.date.slice(0, 10)}` : ''}`,
      label, icon: 'briefcase',
    };
  }
  bindContextSource(table, saleContext, askAbout);
  table.addEventListener('click', event => {
    const context = event.target.closest('.customer-context') && saleContext(event.target, false);
    if (context) askAbout(context);
  });

  return {
    setFilters,
    applyChatFilters(next) {
      const filtered = Boolean(Object.keys(filters).length || Object.keys(next).length);
      setFilters(next, true, filtered);
      return filtered;
    },
    hasFilters: () => Object.keys(filters).length > 0,
    update(snapshot) {
      const first = !latest;
      latest = snapshot;
      chart.update(snapshot);
      const selection = navigator.update(snapshot, geographicKeys.some(key => filters[key]) ? filters : chart.geography());
      if (first) {
        chart.setGeography(selection);
        filters = { ...withoutGeography(filters), ...geographicFilters(selection) };
        putStored(sessionStorage, 'salesroom.filters', filters);
      }
      byId('dashboard-content').setAttribute('aria-busy', 'false');
      renderTable();
    },
  };
}
