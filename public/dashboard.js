import { byId, compactMoney, describeFilters, fullDate, getStored, icon, money, putStored, safe, shortDate } from './ui.js';
import { matchesTransaction } from './filters.js';

const pageSize = 7;
const integer = new Intl.NumberFormat('en-US');

function renderWeekly(weeks) {
  const max = Math.max(...weeks.map(week => week.revenueCents), 1);
  const step = 10 ** Math.floor(Math.log10(max / 3));
  const top = Math.ceil(max / (3 * step)) * 3 * step;
  return `<div class="chart-grid">
    <div class="chart-axis" aria-hidden="true">${[1, 2 / 3, 1 / 3, 0].map(fraction => `<span>${compactMoney(fraction * top)}</span>`).join('')}</div>
    <div class="chart-columns">
      ${weeks.map((week, index) => {
        const value = money(week.revenueCents);
        const label = shortDate(week.date);
        const height = Math.max(1, (week.revenueCents / top) * 100);
        return `<div class="chart-column">
          <div class="bar-area"><div class="bar ds-focus ${index === weeks.length - 1 ? 'current' : ''}" tabindex="0"
            role="img" aria-label="${label} week · ${value}" style="--height:${height}%">
            <span class="bar-tooltip">${label} · ${value}</span></div></div>
          <span class="chart-label ${index % 2 ? 'alternate' : ''}">${label}</span>
        </div>`;
      }).join('')}
    </div>
  </div>`;
}

function renderRegions(regions) {
  const sorted = Object.entries(regions).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...sorted.map(([, total]) => total), 1);
  return `<div class="region-plot">${sorted.map(([region, total]) => `
    <div class="region-row"><strong>${safe(region)}</strong><div class="region-track" aria-hidden="true">
    <div style="--width:${(total / max) * 100}%"></div></div><span>${money(total)}</span></div>
  `).join('')}</div>`;
}

export function createDashboard() {
  let latest = null;
  let filters = getStored(sessionStorage, 'salesroom.filters', {});
  let mode = getStored(sessionStorage, 'salesroom.chart', 'weekly');
  let page = 0;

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
      ? `${integer.format(filtered.length)} matching transactions`
      : `${integer.format(filtered.length)} transactions · newest first`;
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
    byId('transaction-rows').innerHTML = filtered.slice(start, end).map(row => `
      <tr>
        <td class="table-date"><time datetime="${safe(row.date)}">${fullDate(row.date)}</time></td>
        <td class="customer-cell">${safe(row.customer)}</td>
        <td class="numeric amount-cell">${money(row.amountCents, row.currency, 2)} <small>${safe(row.currency)}</small></td>
        <td><span class="region-tag" data-region="${safe(row.region)}">${safe(row.region)}</span></td>
        <td class="rep-cell">${safe(row.rep)}</td>
      </tr>
    `).join('') || '<tr><td class="empty-table" colspan="5">No transactions match these filters.</td></tr>';
    byId('page-count').textContent = filtered.length ? `${start + 1}–${end} of ${integer.format(filtered.length)}` : '0 transactions';
    byId('previous-page').disabled = page === 0;
    byId('next-page').disabled = page >= pages - 1;
  }

  function renderChart() {
    if (!latest) return;
    const plot = byId('revenue-plot');
    const weekly = mode !== 'regions';
    const { weeks, regions } = latest.analytics;
    byId('show-weekly').setAttribute('aria-pressed', weekly);
    byId('show-regions').setAttribute('aria-pressed', !weekly);
    byId('revenue-heading').textContent = weekly ? 'Revenue over time' : 'Revenue by region';
    byId('chart-period').textContent = weekly ? 'Last 12 weeks · USD equivalent' : 'All transactions · USD equivalent';
    plot.setAttribute('aria-label', weekly ? 'Weekly revenue' : 'Revenue by region');
    const activeBar = [...plot.querySelectorAll('.bar')].indexOf(document.activeElement);
    plot.classList.remove('skeleton');
    plot.innerHTML = weekly ? renderWeekly(weeks) : renderRegions(regions);
    if (activeBar >= 0) plot.querySelectorAll('.bar')[activeBar]?.focus();
  }

  function setFilters(next) {
    filters = next;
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
  for (const [id, value] of [['show-weekly', 'weekly'], ['show-regions', 'regions']]) {
    byId(id).addEventListener('click', () => {
      mode = value;
      putStored(sessionStorage, 'salesroom.chart', mode);
      renderChart();
    });
  }

  return {
    setFilters,
    hasFilters: () => Object.keys(filters).length > 0,
    update(snapshot) {
      latest = snapshot;
      for (const [id, text] of [
        ['metric-revenue', money(snapshot.analytics.revenueCents)],
        ['metric-count', integer.format(snapshot.analytics.count)],
        ['metric-average', money(snapshot.analytics.averageCents)],
      ]) {
        const element = byId(id);
        element.classList.remove('skeleton');
        element.textContent = text;
      }
      byId('dashboard-content').setAttribute('aria-busy', 'false');
      renderChart();
      renderTable();
    },
  };
}
