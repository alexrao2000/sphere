import { bindContextSource } from './context-drag.js';
import { marketByName, markets } from './markets.js';
import { continents } from './geography.js';
import { rates } from './money.js';
import { createSearchableSelect } from './searchable-select.js';
import { chartData, chartDateRange, chartQuestion, isTimeGroup } from './chart-data.js';
import { byId, compactMoney, getStored, money, putStored, safe } from './ui.js';

const defaults = { view: 'bar', metric: 'revenue', group: 'week', pieGroup: 'region', scatterAxis: 'date', period: '12', continent: '', region: '', country: '', displayCurrency: 'USD' };
const colors = ['#405bc0', '#16858b', '#aa4b8d', '#b66a27', '#677fc3', '#527c55', '#7557a8', '#758095'];
const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const ticks = [0, 1 / 3, 2 / 3, 1];
const dayMs = 86_400_000;
const dateTick = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const dateDetail = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
function format(value, { metric, displayCurrency }, compact = false) {
  if (metric === 'count') return compact ? compactNumber.format(value) : value.toLocaleString('en-US');
  return compact ? compactMoney(value, displayCurrency) : money(value, displayCurrency, 2);
}

function axisTop(points, metric, valueOf = point => point.value) {
  const max = points.reduce((scale, point) => Math.max(scale, valueOf(point)), 1);
  const magnitude = 10 ** Math.floor(Math.log10(max / 3));
  const step = metric === 'count' ? Math.max(1, magnitude) : magnitude;
  return Math.ceil(max / (3 * step)) * 3 * step;
}

function pointButton(point, display, index, label, extra = '') {
  return `<button type="button" class="chart-mark ds-focus ${extra}" data-point="${index}"
    aria-label="${safe(`${point.label}, ${display}`)}" aria-pressed="false" title="${safe(`${point.label} · ${display}`)}">${label}</button>`;
}

function scatterDetail(point, options) {
  const amount = options.metric !== 'count' && `${format(point.value, options)} ${options.metric === 'average' ? 'average deal' : 'revenue'}`;
  const count = `${point.count.toLocaleString('en-US')} ${point.count === 1 ? 'transaction' : 'transactions'}`;
  const date = point.date && dateDetail.format(Date.parse(point.date));
  return [date, amount, count].filter(Boolean).join(' · ');
}

function scatterDates(points, asOf, period) {
  const { from, until } = chartDateRange(asOf, period);
  const start = Date.parse(from ?? points[0].date);
  const days = Math.round((Date.parse(until) - start) / dayMs) - 1;
  const position = offset => days ? offset / days * 100 : 50;
  const daysOnAxis = [...new Set(ticks.map(tick => Math.round(tick * days)))];
  return {
    x: point => position((Date.parse(point.date) - start) / dayMs),
    ticks: daysOnAxis.map(offset => [position(offset), dateTick.format(start + offset * dayMs)]),
  };
}

function scatterMarkup(points, options, asOf) {
  const { metric, displayCurrency } = options;
  const dates = options.group === 'customer-day';
  const xTop = dates ? null : axisTop(points, 'count', point => point.count);
  const axis = dates ? scatterDates(points, asOf, options.period) : {
    x: point => point.count / xTop * 100,
    ticks: ticks.map(tick => [tick * 100, format(tick * xTop, { ...options, metric: 'count' }, true)]),
  };
  const yTop = axisTop(points, metric);
  const titles = { count: 'Transactions', revenue: `Revenue (${displayCurrency})`, average: `Average deal (${displayCurrency})` };
  return `<div class="scatter-chart">
    <span class="scatter-y-title">${safe(titles[metric])}</span>
    <div class="scatter-y-ticks" aria-hidden="true">${ticks.map(tick =>
      `<span style="--tick:${tick * 100}%">${format(tick * yTop, options, true)}</span>`).join('')}</div>
    <div class="scatter-area">${points.map((point, index) => {
      const style = `--x:${axis.x(point)}%;--y:${point.value / yTop * 100}%`;
      return `<div class="scatter-position" style="${style}">${pointButton(point, scatterDetail(point, options), index, '', 'line-point scatter-point')}</div>`;
    }).join('')}</div>
    <div class="scatter-x-ticks" aria-hidden="true">${axis.ticks.map(([position, label]) =>
      `<span style="--tick:${position}%">${safe(label)}</span>`).join('')}</div>
    <span class="scatter-x-title">${dates ? 'Date (UTC)' : 'Transactions'}</span>
  </div>`;
}

function plotMarkup(points, options) {
  const { metric, view, group } = options;
  const top = axisTop(points, metric);
  const line = view === 'line';
  const pointsOnLine = points.map((point, index) => `${(index + .5) * 1000 / points.length},${100 - point.value / top * 100}`).join(' ');
  const labelWidth = isTimeGroup(group) ? 40 : group === 'customer' ? 140 : 87;
  return `<div class="chart-overflow"><div class="chart-grid" style="--columns:${points.length};--label-width:${labelWidth}px">
    <div class="chart-axis" aria-hidden="true">${[1, 2 / 3, 1 / 3, 0].map(fraction => `<span>${format(fraction * top, options, true)}</span>`).join('')}</div>
    <div class="chart-columns${line ? ' line-chart' : ''}">
      ${line ? `<svg class="chart-line" aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none"><polyline points="${pointsOnLine}" fill="none" vector-effect="non-scaling-stroke"/></svg>` : ''}
      ${points.map((point, index) => {
        const height = point.value / top * 100;
        return `<div class="chart-column"><div class="mark-area" style="--height:${height}%">
            ${pointButton(point, format(point.value, options), index, '', line ? 'line-point' : 'bar-point')}
          </div><span class="chart-label" title="${safe(point.label)}">${safe(point.label)}</span></div>`;
      }).join('')}
    </div>
  </div></div>`;
}

function pieMarkup(points, options) {
  const ranked = points.map((point, index) => ({ ...point, index })).filter(point => point.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = ranked.reduce((sum, point) => sum + point.value, 0);
  if (!total) return '<p class="chart-empty">No values to break down.</p>';
  const slices = ranked.length <= colors.length ? ranked : [
    ...ranked.slice(0, colors.length - 1),
    { label: 'Other', value: ranked.slice(colors.length - 1).reduce((sum, point) => sum + point.value, 0) },
  ];
  const polar = angle => `${50 + 48 * Math.sin(angle)} ${50 - 48 * Math.cos(angle)}`;
  let start = 0;
  const wedges = slices.map(({ index, value }, order) => {
    const angle = value / total * 2 * Math.PI;
    const end = start + angle;
    const attributes = `fill="${colors[order]}"${index === undefined ? '' : ` data-point="${index}"`}`;
    const wedge = value === total ? `<circle cx="50" cy="50" r="48" ${attributes}/>`
      : `<path d="M 50 50 L ${polar(start)} A 48 48 0 ${angle > Math.PI ? 1 : 0} 1 ${polar(end)} Z" ${attributes}/>`;
    start = end;
    return wedge;
  });
  const legend = slices.map((point, order) => {
    const value = format(point.value, options);
    const share = percent.format(point.value / total);
    const label = `<i style="--slice:${colors[order]}"></i><span>${safe(point.label)}</span><span>${share}</span>`;
    return point.index === undefined ? `<div class="pie-key" title="${safe(value)}">${label}</div>`
      : pointButton(point, `${value}, ${share}`, point.index, label, 'pie-key');
  });
  return `<div class="pie-chart"><svg class="pie-slices" viewBox="0 0 100 100" aria-hidden="true">${wedges.join('')}</svg>
    <div class="pie-legend" aria-label="Share of ${options.metric === 'count' ? 'transactions' : 'revenue'}">${legend.join('')}</div></div>`;
}

export function createChart({ onFilter, onAsk, onGeographyChange }) {
  const state = { ...defaults, ...getStored(sessionStorage, 'salesroom.chart-options', {}) };
  const plot = byId('revenue-plot');
  const controls = {
    metric: byId('chart-metric'), group: byId('chart-group'),
    period: byId('chart-period-select'), region: byId('chart-region'), country: byId('chart-country'),
    displayCurrency: byId('chart-currency'),
  };
  const initialMarket = marketByName.get(state.country);
  if (!continents.includes(state.continent)) state.continent = initialMarket?.continent || '';
  controls.region.append(...continents.map(continent => new Option(continent, continent)));
  const syncControls = [];
  controls.country.append(...markets.map(market => new Option(market.name, market.name)));
  controls.displayCurrency.replaceChildren(...Object.keys(rates).map(code => new Option(code, code)));
  const views = [...byId('chart-views').querySelectorAll('button')];
  if (!views.some(button => button.dataset.chartView === state.view)) state.view = defaults.view;
  if (!Array.from(controls.group.options).some(option => option.value === state.pieGroup && !isTimeGroup(option.value))) state.pieGroup = defaults.pieGroup;
  if (state.view === 'pie' && state.metric === 'average') state.metric = defaults.metric;
  const readout = byId('chart-readout');
  const viewSales = byId('chart-view-sales');
  const ask = byId('chart-ask');
  const clientField = byId('scatter-client-field');
  const clientGrip = clientField.querySelector('.component-grip');
  const clientSelect = byId('scatter-client');
  const syncClient = createSearchableSelect(clientSelect);
  const scatterSettings = byId('scatter-axis-setting');
  const scatterAxes = [...scatterSettings.querySelectorAll('[data-scatter-axis]')];
  let latest = null;
  let points = [];
  let clients = [];
  let selectedKey = null;
  let selectedClient = null;
  let regions;

  const scatterAxis = () => state.scatterAxis === 'count' && state.metric !== 'count' ? 'count' : 'date';
  const groupFor = () => state.view === 'scatter' ? (scatterAxis() === 'date' ? 'customer-day' : 'customer')
    : state.view === 'pie' ? state.pieGroup : state.group;
  const selectedPoint = () => points.find(item => item.key === selectedKey);
  const selectedScope = () => selectedPoint() ?? clients.find(item => item.key === selectedClient);

  function updateClientOptions() {
    const names = clients.map(client => client.label);
    const previous = [...clientSelect.options].slice(1);
    if (previous.length !== names.length || previous.some((option, index) => option.value !== names[index])) {
      clientSelect.replaceChildren(new Option('Find a client', ''), ...names.map(client => new Option(client, client)));
    }
    clientSelect.disabled = !clients.length;
  }

  function showDetail(point = selectedScope()) {
    const scatter = state.view === 'scatter';
    const value = point ? scatter ? scatterDetail(point, state) : format(point.value, state) : '';
    readout.textContent = point ? `${point.label} · ${value}` : '';
    const selection = selectedScope();
    const active = Boolean(selection);
    if (scatter) {
      clientSelect.value = selectedClient ?? '';
      clientGrip.disabled = !active;
      syncClient();
    }
    ask.hidden = !active;
    viewSales.hidden = !active;
    const pressedKey = selectedKey ?? (scatter && scatterAxis() === 'count' ? selectedClient : null);
    for (const mark of plot.querySelectorAll('[data-point]')) {
      const item = points[Number(mark.dataset.point)];
      const selected = item?.key === pressedKey;
      if (scatter) mark.toggleAttribute('data-client-match', Boolean(selectedClient && item?.label === selectedClient));
      if (mark.matches('button')) mark.setAttribute('aria-pressed', String(selected));
      else mark.toggleAttribute('data-selected', selected);
    }
  }

  function render() {
    if (!latest) return;
    const focused = plot.contains(document.activeElement) ? points[Number(document.activeElement.dataset.point)]?.key : undefined;
    const nextRegions = Object.keys(latest.analytics.regions);
    if (!regions) {
      regions = nextRegions;
      controls.region.append(...regions.map(region => new Option(region, region)));
      if (!regions.includes(state.region)) state.region = '';
    }
    const pie = state.view === 'pie';
    const scatter = state.view === 'scatter';
    const options = { ...state, group: groupFor() };
    const asOf = latest.asOf ?? new Date().toISOString();
    points = chartData(latest.transactions, regions, asOf, options);
    clients = !scatter ? [] : options.group === 'customer' ? points
      : chartData(latest.transactions, regions, asOf, { ...options, group: 'customer' });
    if (!selectedPoint()) selectedKey = null;
    if (!clients.some(client => client.key === selectedClient)) selectedClient = null;
    const groupField = controls.group.closest('.chart-field');
    groupField.hidden = scatter;
    controls.group.disabled = scatter;
    clientField.hidden = !scatter;
    scatterSettings.hidden = !scatter;
    for (const axis of scatterAxes) {
      axis.setAttribute('aria-pressed', String(axis.dataset.scatterAxis === scatterAxis()));
      axis.disabled = axis.dataset.scatterAxis === 'count' && state.metric === 'count';
    }
    if (scatter) updateClientOptions();
    else {
      clientSelect.disabled = true;
      syncClient();
    }
    controls.group.value = options.group;
    for (const option of controls.group.options) option.disabled = pie && isTimeGroup(option.value);
    controls.metric.querySelector('[value=average]').disabled = pie;
    controls.region.value = state.region || state.continent;
    controls.country.value = state.country;
    for (const option of controls.region.options) {
      if (regions.includes(option.value)) {
        option.textContent = state.country === 'United States' && option.value !== 'International'
          ? `U.S. ${option.value}` : `Territory · ${option.value}`;
      }
    }
    for (const button of views) {
      button.setAttribute('aria-pressed', String(button.dataset.chartView === state.view));
      button.disabled = button.dataset.chartView === 'pie' && state.metric === 'average';
    }
    controls.displayCurrency.disabled = state.metric === 'count';
    for (const sync of syncControls) sync();
    plot.classList.remove('skeleton');
    plot.innerHTML = !points.length ? '<p class="chart-empty">No transactions in this view.</p>'
      : pie ? pieMarkup(points, options) : scatter ? scatterMarkup(points, options, asOf) : plotMarkup(points, options);
    showDetail();
    if (focused !== undefined) plot.querySelector(`button[data-point="${points.findIndex(point => point.key === focused)}"]`)?.focus({ preventScroll: true });
  }

  function change(key, value) {
    const previousGroup = groupFor();
    state[key] = value;
    if (key === 'metric' && value === 'count') state.scatterAxis = 'date';
    if (previousGroup !== groupFor() || (state.view !== 'scatter' && key !== 'view' && key !== 'displayCurrency')) selectedKey = null;
    putStored(sessionStorage, 'salesroom.chart-options', state);
    render();
  }

  for (const [key, control] of Object.entries(controls)) {
    if ([...control.options].some(option => option.value === state[key])) control.value = state[key];
    else if (key !== 'region') state[key] = defaults[key];
    control.addEventListener('change', () => {
      if (key === 'country') {
        const country = control.value;
        onGeographyChange({
          country, continent: marketByName.get(country)?.continent || state.continent,
          region: country === state.country ? state.region : '',
        });
      } else if (key === 'region') {
        const value = control.value;
        const usTerritory = state.country === 'United States' && value && value !== 'International' && regions.includes(value);
        onGeographyChange(continents.includes(value) ? { continent: value }
          : { region: value, country: usTerritory ? state.country : '' });
      } else change(key === 'group' && state.view === 'pie' ? 'pieGroup' : key, control.value);
    });
    const grip = document.querySelector(`[data-chart-grip="${control.id}"]`);
    syncControls.push(createSearchableSelect(control));
    function component() {
      const title = control.labels[0].textContent.trim();
      const value = control.selectedOptions[0]?.textContent;
      const label = [title, value].filter(Boolean).join(' · ');
      if ((key === 'region' || key === 'country') && control.value) {
        const continent = continents.includes(control.value);
        const scoped = key === 'region' && state.country === 'United States' && !continent && control.value !== 'International';
        const filters = { [continent ? 'continent' : key]: control.value, ...(scoped && { country: state.country }) };
        return { ...chartQuestion(state.metric, filters), label, icon: 'globe' };
      }
      return { question: 'Tell me', scope: ` about chart controls (${label})`, label, icon: 'trend' };
    }
    bindContextSource(grip.closest('.chart-field'), target => target.closest('select') ? null : component(), onAsk, { touch: true });
    grip.addEventListener('click', () => onAsk(component()));
  }
  for (const button of views) button.addEventListener('click', () => {
    if (state.view !== 'pie' && button.dataset.chartView === 'pie' && !isTimeGroup(state.group)) state.pieGroup = state.group;
    change('view', button.dataset.chartView);
  });

  for (const axis of scatterAxes) axis.addEventListener('click', () => change('scatterAxis', axis.dataset.scatterAxis));

  clientSelect.addEventListener('change', () => {
    selectedClient = clientSelect.value || null;
    selectedKey = null;
    showDetail();
  });

  const pointAt = target => points[Number(target.closest?.('[data-point]')?.dataset.point)];
  plot.addEventListener('click', event => {
    const point = pointAt(event.target);
    if (!point) return;
    const deselect = selectedKey === point.key || (state.view === 'scatter' && !point.date && selectedClient === point.label);
    selectedKey = deselect ? null : point.key;
    if (state.view === 'scatter') selectedClient = deselect ? null : point.label;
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
  const pointContext = point => point && {
    ...chartQuestion(state.metric, point.filters),
    label: point.date ? `${point.label} · ${dateTick.format(Date.parse(point.date))}` : point.label,
  };
  bindContextSource(plot, target => pointContext(pointAt(target)), onAsk);
  const clientContext = () => pointContext(clients.find(item => item.key === selectedClient));
  bindContextSource(clientGrip, clientContext, onAsk, { touch: true });
  clientGrip.addEventListener('click', () => {
    const context = clientContext();
    if (context) onAsk(context);
  });
  viewSales.addEventListener('click', () => {
    const point = selectedScope();
    if (point) onFilter(point.filters);
  });
  ask.addEventListener('click', () => {
    const context = pointContext(selectedScope());
    if (context) onAsk(context);
  });

  return {
    geography: () => ({ continent: state.continent, region: state.region, country: state.country }),
    setGeography({ continent = '', region = '', country = '' }) {
      if (state.continent === continent && state.region === region && state.country === country) return;
      Object.assign(state, { continent, region });
      change('country', country);
    },
    update(snapshot) { latest = snapshot; render(); },
  };
}
