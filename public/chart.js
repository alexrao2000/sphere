import { bindContextSource } from './context-drag.js';
import { chartData, chartQuestion } from './chart-data.js';
import { byId, compactMoney, getStored, money, putStored, safe } from './ui.js';

const defaults = { view: 'bar', metric: 'revenue', group: 'week', period: '12', region: '' };
const metricLabels = { revenue: 'Revenue', average: 'Average deal', count: 'Transactions' };
const groupLabels = { week: 'Week', month: 'Month', region: 'Region' };
const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
function format(value, metric, compact = false) {
  if (metric === 'count') return compact ? compactNumber.format(value) : value.toLocaleString('en-US');
  return compact ? compactMoney(value) : money(value, 'USD', 2);
}

function axisTop(points, metric) {
  const max = Math.max(...points.map(point => point.value), 1);
  const magnitude = 10 ** Math.floor(Math.log10(max / 3));
  const step = metric === 'count' ? Math.max(1, magnitude) : magnitude;
  return Math.ceil(max / (3 * step)) * 3 * step;
}

function pointButton(point, display, index, label, extra = '') {
  return `<button type="button" class="chart-mark ds-focus ${extra}" data-point="${index}"
    aria-label="${safe(`${point.label}, ${display}`)}" aria-pressed="false" title="${safe(`${point.label} · ${display}`)}">${label}</button>`;
}

function plotMarkup(points, metric, view) {
  const top = axisTop(points, metric);
  const line = view === 'line';
  const pointsOnLine = points.map((point, index) => `${(index + .5) * 1000 / points.length},${100 - point.value / top * 100}`).join(' ');
  return `<div class="chart-overflow"><div class="chart-grid" style="--columns:${points.length}">
    <div class="chart-axis" aria-hidden="true">${[1, 2 / 3, 1 / 3, 0].map(fraction => `<span>${format(fraction * top, metric, true)}</span>`).join('')}</div>
    <div class="chart-columns${line ? ' line-chart' : ''}">
      ${line ? `<svg class="chart-line" aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none"><polyline points="${pointsOnLine}" fill="none" vector-effect="non-scaling-stroke"/></svg>` : ''}
      ${points.map((point, index) => {
        const height = point.value / top * 100;
        return `<div class="chart-column"><div class="mark-area" style="--height:${height}%">
            ${pointButton(point, format(point.value, metric), index, '', line ? 'line-point' : 'bar-point')}
          </div><span class="chart-label">${safe(point.label)}</span></div>`;
      }).join('')}
    </div>
  </div></div>`;
}

function dataTable(points, metric, group) {
  return `<div class="chart-data-scroll"><table class="chart-data-table"><thead><tr><th scope="col">${groupLabels[group]}</th><th scope="col" class="numeric">${metricLabels[metric]}</th></tr></thead>
    <tbody>${points.map((point, index) => {
      const value = format(point.value, metric);
      return `<tr><td>${pointButton(point, value, index, safe(point.label), 'table-point')}</td><td class="numeric">${value}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

export function createChart({ onFilter, onAsk, onRegionChange }) {
  const state = { ...defaults, ...getStored(sessionStorage, 'salesroom.chart-options', {}) };
  const plot = byId('revenue-plot');
  const controls = {
    metric: byId('chart-metric'), group: byId('chart-group'),
    period: byId('chart-period-select'), region: byId('chart-region'),
  };
  const views = [...byId('chart-views').querySelectorAll('button')];
  const readout = byId('chart-readout');
  const viewSales = byId('chart-view-sales');
  const ask = byId('chart-ask');
  let latest = null;
  let points = [];
  let selectedKey = null;
  let regions;

  function showDetail(point = points.find(item => item.key === selectedKey)) {
    readout.textContent = point ? `${point.label} · ${format(point.value, state.metric)}` : '';
    const active = points.some(item => item.key === selectedKey);
    ask.hidden = !active;
    viewSales.hidden = !active;
    for (const button of plot.querySelectorAll('[data-point]')) {
      button.setAttribute('aria-pressed', String(points[Number(button.dataset.point)]?.key === selectedKey));
    }
  }

  function render() {
    if (!latest) return;
    const focused = plot.contains(document.activeElement) ? document.activeElement.dataset.point : undefined;
    const nextRegions = Object.keys(latest.analytics.regions);
    if (!regions) {
      regions = nextRegions;
      controls.region.replaceChildren(new Option('All regions', ''), ...regions.map(region => new Option(region, region)));
      controls.region.value = regions.includes(state.region) ? state.region : '';
      state.region = controls.region.value;
    }
    points = chartData(latest.transactions, regions, latest.asOf ?? new Date().toISOString(), state);
    for (const button of views) button.setAttribute('aria-pressed', String(button.dataset.chartView === state.view));
    byId('chart-period').textContent = metricLabels[state.metric] + (state.metric === 'count' ? '' : ' · USD equivalent');
    plot.classList.remove('skeleton');
    plot.innerHTML = !points.length ? '<p class="chart-empty">No transactions in this view.</p>'
      : state.view === 'table' ? dataTable(points, state.metric, state.group) : plotMarkup(points, state.metric, state.view);
    showDetail();
    if (focused !== undefined) plot.querySelector(`[data-point="${focused}"]`)?.focus({ preventScroll: true });
  }

  function change(key, value) {
    state[key] = value;
    if (key !== 'view') selectedKey = null;
    putStored(sessionStorage, 'salesroom.chart-options', state);
    render();
  }

  for (const [key, control] of Object.entries(controls)) {
    if ([...control.options].some(option => option.value === state[key])) control.value = state[key];
    else if (key !== 'region') state[key] = defaults[key];
    control.addEventListener('change', () => {
      change(key, control.value);
      if (key === 'region') onRegionChange(control.value);
    });
  }
  for (const button of views) button.addEventListener('click', () => change('view', button.dataset.chartView));

  const pointAt = target => points[Number(target.closest?.('[data-point]')?.dataset.point)];
  plot.addEventListener('click', event => {
    const point = pointAt(event.target);
    if (!point) return;
    selectedKey = selectedKey === point.key ? null : point.key;
    showDetail();
  });
  for (const eventName of ['pointerover', 'focusin']) {
    plot.addEventListener(eventName, event => {
      const point = pointAt(event.target);
      if (point) showDetail(point);
    });
  }
  plot.addEventListener('pointerleave', () => showDetail());
  plot.addEventListener('focusout', event => { if (!plot.contains(event.relatedTarget)) showDetail(); });
  bindContextSource(plot, target => {
    const point = pointAt(target);
    return point && chartQuestion(state.metric, point.filters);
  }, onAsk);
  viewSales.addEventListener('click', () => {
    const point = points.find(item => item.key === selectedKey);
    if (point) onFilter(point.filters);
  });
  ask.addEventListener('click', () => {
    const point = points.find(item => item.key === selectedKey);
    if (point) onAsk(chartQuestion(state.metric, point.filters));
  });

  return {
    region: () => state.region,
    setRegion(region) {
      if (state.region === region) return;
      controls.region.value = region;
      change('region', region);
    },
    update(snapshot) { latest = snapshot; render(); },
  };
}
