import { dayMs } from '../shared/dates.ts';
import { bindContextSource } from './context-drag.js';
import { marketByName, markets } from '../shared/markets.js';
import { continents } from '../shared/geography.js';
import { rates } from '../shared/money.ts';
import { createSearchableSelect } from './searchable-select.js';
import { arrangeItems, loadItemOrder, moveItem, previewItemOrder } from './item-order.js';
import { chartData, chartDateRange, chartQuestion, isTimeGroup } from '../shared/chart-data.ts';
import { createChartNotes } from './chart-notes.js';
import { bindChartZoom } from './chart-zoom.js';
import { byId, compactMoney, getStored, icon, money, putStored, safe } from './ui.js';

const defaults = { view: 'bar', metric: 'revenue', group: 'week', scatterAxis: 'date', period: '12', continent: '', region: '', country: '', displayCurrency: 'USD' };
const colors = ['#405bc0', '#16858b', '#aa4b8d', '#b66a27', '#677fc3', '#527c55', '#7557a8', '#758095'];
const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const ticks = [0, 1 / 3, 2 / 3, 1];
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
    aria-label="${safe(`${point.label}, ${display}`)}" aria-pressed="false">${label}</button>`;
}

function scatterDetails(point, options) {
  const amount = options.metric !== 'count' && `${format(point.value, options)} ${options.metric === 'average' ? 'average deal' : 'revenue'}`;
  const count = transactionCount(point);
  const date = point.date && dateDetail.format(Date.parse(point.date));
  return [date, amount, count].filter(Boolean);
}

function transactionCount(point) {
  return `${point.count.toLocaleString('en-US')} ${point.count === 1 ? 'transaction' : 'transactions'}`;
}

function scatterDates(points, asOf, { period, zoom }) {
  const { from, until } = chartDateRange(asOf, period, zoom);
  const start = Date.parse(from ?? points[0].date);
  const days = Math.round((Date.parse(until) - start) / dayMs) - 1;
  const position = offset => days ? offset / days * 100 : 50;
  const daysOnAxis = [...new Set(ticks.map(tick => Math.round(tick * days)))];
  return {
    start, days,
    x: point => position((Date.parse(point.date) - start) / dayMs),
    ticks: daysOnAxis.map(offset => [position(offset), dateTick.format(start + offset * dayMs)]),
  };
}

function scatterMarkup(points, options, asOf) {
  const { metric, displayCurrency } = options;
  const dates = options.group === 'customer-day';
  const xTop = dates ? null : axisTop(points, 'count', point => point.count);
  const axis = dates ? scatterDates(points, asOf, options) : {
    x: point => point.count / xTop * 100,
    ticks: ticks.map(tick => [tick * 100, format(tick * xTop, { ...options, metric: 'count' }, true)]),
  };
  const yTop = axisTop(points, metric);
  const titles = { count: 'Transactions', revenue: `Revenue (${displayCurrency})`, average: `Average Deal (${displayCurrency})` };
  return `<div class="scatter-chart">
    <span class="scatter-y-title">${safe(titles[metric])}</span>
    <div class="scatter-y-ticks" aria-hidden="true">${ticks.map(tick =>
      `<span style="--tick:${tick * 100}%">${format(tick * yTop, options, true)}</span>`).join('')}</div>
    <div class="scatter-area"${dates ? ` data-zoom-area data-epoch="${axis.start}" data-days="${axis.days}" data-tooltip-above="activity-chart" data-tooltip="Drag to zoom in on dates"` : ''}>${points.map((point, index) => {
      const style = `--x:${axis.x(point)}%;--y:${point.value / yTop * 100}%`;
      return `<div class="scatter-position" style="${style}">${pointButton(point, scatterDetails(point, options).join(' · '), index, '', 'line-point scatter-point')}</div>`;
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
    <div class="chart-columns${line ? ' line-chart' : ''}"${isTimeGroup(group) ? ' data-zoom-area data-tooltip-above="activity-chart" data-tooltip="Drag to zoom in on dates"' : ''}>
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
    const label = `<i style="--slice:${colors[order]}"></i><span class="pie-label">${safe(point.label)}</span><span class="pie-share">${share}</span>`;
    return point.index === undefined ? `<div class="pie-key ds-focus" tabindex="0" title="${safe(value)}">${label}</div>`
      : pointButton(point, `${value}, ${share}`, point.index, label, 'pie-key');
  });
  return `<div class="pie-chart"><svg class="pie-slices" viewBox="0 0 100 100" aria-hidden="true"><g>${wedges.join('')}</g></svg>
    <div class="pie-legend" role="group" aria-label="Share of ${options.metric === 'count' ? 'transactions' : 'revenue'}">${legend.join('')}</div></div>`;
}

function enablePieRotation(plot, onRotate) {
  let angle = 0;
  let dragged = false;
  plot.addEventListener('pointerdown', event => {
    dragged = false;
    const pie = event.target.closest('.pie-slices');
    if (!pie || !event.isPrimary || event.button !== 0) return;
    const session = new AbortController();
    const { signal } = session;
    const box = pie.getBoundingClientRect();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const bearing = point => Math.hypot(point.clientX - x, point.clientY - y) < 8 ? null
      : Math.atan2(point.clientY - y, point.clientX - x);
    let previous = bearing(event);

    window.addEventListener('pointermove', move => {
      if (event.pointerId !== move.pointerId) return;
      if (!dragged && Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) < 7) return;
      dragged = true;
      plot.dataset.rotatingPie = '';
      const next = bearing(move);
      if (next !== null && previous !== null) {
        angle = (angle + next - previous) % (2 * Math.PI);
        plot.style.setProperty('--pie-angle', `${angle}rad`);
        onRotate();
      }
      previous = next;
    }, { signal });
    const finish = () => {
      delete plot.dataset.rotatingPie;
      session.abort();
    };
    for (const type of ['pointerup', 'pointercancel']) {
      window.addEventListener(type, end => { if (event.pointerId === end.pointerId) finish(); }, { signal });
    }
    window.addEventListener('blur', finish, { signal });
  });
  return () => dragged;
}

function enableChartOrder(container, groups, storageKey, status, { changingItems = false } = {}) {
  const keyByItem = new Map([...groups].flatMap(([key, items]) => items.map(item => [item, key])));
  const visibleItems = () => [...container.children].filter(item => !item.hidden);
  const arrange = keys => arrangeItems(container, keys.flatMap(key => groups.get(key)));
  arrange(loadItemOrder(storageKey, [...groups.keys()], { changingItems }));

  function save(item, items) {
    const keys = items.map(element => keyByItem.get(element));
    arrange(keys);
    putStored(localStorage, storageKey, keys);
    const label = item.querySelector('label, .pie-label')?.textContent ?? item.textContent.trim();
    status.textContent = `${label} moved to position ${items.indexOf(item) + 1} of ${items.length}.`;
  }

  return {
    preview(item) {
      return previewItemOrder(item, visibleItems(), items => save(item, items));
    },
    moveWithKeyboard(item, event) {
      if (!event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const columns = getComputedStyle(container).gridTemplateColumns.split(' ').length;
      const shift = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
      const items = visibleItems();
      const index = items.indexOf(item);
      const next = moveItem(items, index, index + shift);
      if (next === items) return;
      save(item, next);
      event.target.focus({ preventScroll: true });
    },
  };
}

export function createChart({ onFilter, onAsk, onGeographyChange }) {
  const { pieGroup: savedPieGroup, pieGroupOverride = savedPieGroup === 'region' ? null : savedPieGroup, ...saved } =
    getStored(sessionStorage, 'salesroom.chart-options', {}) ?? {};
  const state = { ...defaults, ...saved };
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
  const viewGroup = byId('chart-views');
  const views = [...viewGroup.children];
  if (!views.some(button => button.dataset.chartView === state.view)) state.view = defaults.view;
  state.pieGroupOverride = [...controls.group.options].some(option => option.value === pieGroupOverride && !isTimeGroup(option.value))
    ? pieGroupOverride : null;
  if (state.view === 'pie' && state.metric === 'average') state.metric = defaults.metric;
  const detail = byId('chart-detail');
  const readout = byId('chart-readout');
  const comparison = readout.cloneNode(true);
  comparison.id = 'chart-compare-readout';
  comparison.hidden = true;
  comparison.setAttribute('aria-label', 'Preview point');
  for (const node of comparison.querySelectorAll('[id]')) node.removeAttribute('id');
  readout.after(comparison);
  const readoutParts = output => Object.fromEntries([...output.querySelectorAll('[data-readout-part]')]
    .map(node => [node.dataset.readoutPart, node]));
  const primaryParts = readoutParts(readout);
  const comparisonParts = readoutParts(comparison);
  comparisonParts.mode.textContent = 'Preview';
  comparisonParts.mode.hidden = false;
  const actions = byId('chart-detail-actions');
  const clear = byId('chart-clear');
  const noteAction = byId('chart-note-action');
  const card = plot.closest('.revenue-card');
  const zoomInfo = byId('chart-zoom');
  const zoomRange = byId('chart-zoom-range');
  const compactZoomRange = byId('chart-zoom-compact');
  const resetZoom = byId('chart-zoom-reset');
  const viewSales = byId('chart-view-sales');
  const ask = byId('chart-ask');
  const clientField = byId('scatter-client-field');
  const clientSelect = byId('scatter-client');
  const controlGroup = controls.group.closest('.chart-controls');
  const fields = new Map([...controlGroup.children].filter(field => field !== clientField)
    .map(field => [field.querySelector('select').id, [field]]));
  fields.get(controls.group.id).push(clientField);
  const orderStatus = byId('chart-order-status');
  const controlOrder = enableChartOrder(controlGroup, fields, 'salesroom.chartControlOrder', orderStatus);
  const viewOrder = enableChartOrder(viewGroup, new Map(views.map(button => [button.dataset.chartView, [button]])),
    'salesroom.chartViewOrder', orderStatus);
  const scatterSettings = byId('scatter-axis-setting');
  const axisGroup = scatterSettings.querySelector('.scatter-axis-choices');
  const scatterAxes = [...axisGroup.children];
  const axisOrder = enableChartOrder(axisGroup, new Map(scatterAxes.map(axis => [axis.dataset.scatterAxis, [axis]])),
    'salesroom.scatterAxisOrder', orderStatus);
  const notes = createChartNotes({
    onChange: showDetail,
    getAnchor() {
      const mark = noteMark();
      return mark && noteAnchorBounds(mark);
    },
    onOutsideDismiss: clearSelection,
  });
  let latest = null;
  let renderedSnapshot = null;
  let legendDrag = false;
  let legendOrder;
  let points = [];
  let clients = [];
  let selectedKey = null;
  let selectedClient = null;
  let selectedSlice = false;
  let inspectedKey = null;
  let restoringMarkFocus = false;
  let refractedDots = new Set();
  let regions;

  const scatterAxis = () => state.scatterAxis === 'count' && state.metric !== 'count' ? 'count' : 'date';
  const pieGroup = () => state.pieGroupOverride ?? (state.region || state.continent || state.country ? 'customer'
    : isTimeGroup(state.group) ? 'region' : state.group);
  const groupFor = () => state.view === 'scatter' ? (scatterAxis() === 'date' ? 'customer-day' : 'customer')
    : state.view === 'pie' ? pieGroup() : state.group;
  const selectedPoint = () => points.find(item => item.key === selectedKey);
  const selectedScope = () => selectedPoint() ?? clients.find(item => item.key === selectedClient);
  const inspectedPoint = () => points.find(item => item.key === inspectedKey);
  const readoutPoint = () => selectedScope() ?? inspectedPoint();
  const noteKey = point => point && JSON.stringify([
    groupFor(), state.metric, state.period, state.zoom ?? null, state.continent, state.region, state.country, point.key,
  ]);

  function refractNoteDots(lens, anchor) {
    const shifts = new Map();
    if (lens) {
      const { x, y, width, height } = lens;
      const centerX = x + width / 2;
      const centerY = y + height / 2;
      for (const dot of plot.querySelectorAll('.line-point')) {
        if (dot === anchor) continue;
        const bounds = dot.getBoundingClientRect();
        const dx = bounds.left + bounds.width / 2 - centerX;
        const dy = bounds.top + bounds.height / 2 - centerY;
        if (Math.abs(dx) >= width / 2 || Math.abs(dy) >= height / 2) continue;
        const distance = Math.hypot(dx, dy);
        const strength = Math.max(1, 8 - distance * .45);
        const angle = distance < 1 ? -Math.PI / 4 : Math.atan2(dy, dx);
        shifts.set(dot, [Math.cos(angle) * strength, Math.sin(angle) * strength]);
      }
    }
    for (const dot of refractedDots) {
      if (shifts.has(dot)) continue;
      dot.removeAttribute('data-note-refraction');
      dot.style.removeProperty('--note-refraction');
    }
    for (const [dot, [x, y]] of shifts) {
      dot.setAttribute('data-note-refraction', '');
      dot.style.setProperty('--note-refraction', `${x}px ${y}px`);
    }
    refractedDots = new Set(shifts.keys());
  }

  function noteMark() {
    const point = selectedPoint();
    return point && plot.querySelector(
      `${selectedSlice ? '.pie-slices ' : 'button'}[data-point="${points.indexOf(point)}"]`,
    );
  }

  function noteAnchorBounds(mark, bounds = mark.getBoundingClientRect()) {
    if (!mark.classList.contains('line-point')) return bounds;
    const cornerOffset = 10;
    const x = (bounds.left + bounds.right) / 2 - cornerOffset;
    const y = (bounds.top + bounds.bottom) / 2 - cornerOffset;
    return new DOMRect(x, y, 2 * cornerOffset, 2 * cornerOffset);
  }

  function positionNoteAction() {
    const mark = noteMark();
    if (!mark) {
      noteAction.hidden = true;
      refractNoteDots();
      return;
    }
    const plotBounds = plot.getBoundingClientRect();
    const visible = (mark.closest('.chart-overflow, .pie-legend') ?? plot).getBoundingClientRect();
    const bounds = mark.getBoundingClientRect();
    const left = Math.max(bounds.left, visible.left);
    const right = Math.min(bounds.right, visible.right);
    const top = Math.max(bounds.top, visible.top);
    const bottom = Math.min(bounds.bottom, visible.bottom);
    noteAction.hidden = right <= left || bottom <= top;
    if (noteAction.hidden) {
      refractNoteDots();
      return;
    }

    const { width, height } = noteAction.getBoundingClientRect();
    const cardBounds = card.getBoundingClientRect();
    const isDot = mark.classList.contains('line-point');
    const anchor = noteAnchorBounds(mark, bounds);
    const rightStart = isDot ? anchor.right : right + 3;
    const leftEnd = isDot ? anchor.left : left - 3;
    const preferredLeft = rightStart + width <= plotBounds.right ? rightStart : leftEnd - width;
    const x = Math.max(plotBounds.left, Math.min(plotBounds.right - width, preferredLeft));
    const above = isDot ? anchor.top - height : top - (height + 3) / 2 - 5;
    const y = Math.max(plotBounds.top, above);
    refractNoteDots(isDot ? { x, y, width, height } : undefined, mark);
    noteAction.style.left = `${x - cardBounds.left - card.clientLeft}px`;
    noteAction.style.top = `${y - cardBounds.top - card.clientTop}px`;
    notes.followAnchor();
  }

  const notePositionObserver = new ResizeObserver(positionNoteAction);
  notePositionObserver.observe(plot);
  notePositionObserver.observe(card);
  plot.addEventListener('scroll', positionNoteAction, { capture: true, passive: true });

  function updateClientOptions() {
    const names = clients.map(client => client.label);
    const previous = [...clientSelect.options].slice(1);
    if (previous.length !== names.length || previous.some((option, index) => option.value !== names[index])) {
      clientSelect.replaceChildren(new Option('Find a client', ''), ...names.map(client => new Option(client, client)));
    }
    clientSelect.disabled = !clients.length;
  }

  function renderReadout(parts, point) {
    const metricName = { revenue: 'revenue', average: 'average deal', count: point.count === 1 ? 'transaction' : 'transactions' }[state.metric];
    parts.label.textContent = point.label;
    parts.label.dataset.tooltip = point.label;
    parts.value.textContent = format(point.value, state);
    const metricIcon = { revenue: 'revenue', average: 'trend', count: 'stack' }[state.metric];
    parts.metric.dataset.tooltip = metricName;
    if (parts.metric.dataset.metricIcon !== metricIcon) {
      parts.metric.innerHTML = icon(metricIcon);
      parts.metric.dataset.metricIcon = metricIcon;
    }
    parts.metricName.textContent = ` ${metricName}`;
    parts.date.hidden = !point.date;
    if (point.date) {
      const time = Date.parse(point.date);
      const fullDate = dateDetail.format(time);
      parts.date.dateTime = point.date;
      parts.date.setAttribute('aria-label', fullDate);
      parts.date.dataset.tooltip = fullDate;
      parts.dateFull.textContent = fullDate;
      parts.dateShort.textContent = dateTick.format(time);
    }
    parts.count.hidden = state.view !== 'scatter' || state.metric === 'count';
    if (!parts.count.hidden) {
      parts.count.dataset.tooltip = transactionCount(point);
      parts.countValue.textContent = point.count.toLocaleString('en-US');
      parts.countUnit.textContent = point.count === 1 ? ' transaction' : ' transactions';
    }
  }

  function showReadout() {
    const inspected = inspectedPoint();
    const selected = selectedScope();
    const point = selected ?? inspected;
    const comparing = Boolean(selected && inspected && selected.key !== inspected.key);
    for (const mark of plot.querySelectorAll('[data-chart-preview]')) mark.removeAttribute('data-chart-preview');
    if (inspected) {
      for (const mark of plot.querySelectorAll(`[data-point="${points.indexOf(inspected)}"]`)) mark.dataset.chartPreview = '';
    }
    detail.hidden = !point;
    detail.toggleAttribute('data-comparing', comparing);
    comparison.hidden = !comparing;
    primaryParts.mode.hidden = !comparing;
    if (point) renderReadout(primaryParts, point);
    if (comparing) renderReadout(comparisonParts, inspected);
    actions.hidden = !point;
    const clearLabel = selected ? 'Clear chart selection' : 'Close chart details';
    clear.setAttribute('aria-label', clearLabel);
    clear.dataset.tooltip = `${clearLabel} (Esc)`;
    notes.show(points.includes(point) ? noteKey(point) : undefined);
  }

  function showDetail() {
    showReadout();
    const point = selectedPoint();
    notes.select(point && {
      key: noteKey(point),
      label: point.label,
      date: point.date ? dateDetail.format(Date.parse(point.date)) : '',
    });
    positionNoteAction();
    const scatter = state.view === 'scatter';
    if (scatter) {
      clientSelect.value = selectedClient ?? '';
      syncClient();
    }
    const pressedKey = selectedKey ?? (scatter && scatterAxis() === 'count' ? selectedClient : null);
    for (const mark of plot.querySelectorAll('[data-point]')) {
      const item = points[Number(mark.dataset.point)];
      const selected = item?.key === pressedKey;
      const annotated = Boolean(notes.get(noteKey(item)));
      mark.toggleAttribute('data-chart-note', annotated);
      if (mark.matches('button')) {
        const badge = mark.querySelector('.chart-note-badge');
        if (annotated && !badge) {
          mark.insertAdjacentHTML('beforeend', `<span class="chart-note-badge" aria-hidden="true">${icon('note')}</span>`);
        } else if (!annotated) badge?.remove();
      }
      if (scatter) mark.toggleAttribute('data-client-match', Boolean(selectedClient && item?.label === selectedClient));
      if (mark.matches('button')) {
        mark.setAttribute('aria-pressed', String(selected));
        const description = [mark.matches('.pie-key') && 'item-order-help', annotated && 'chart-note-help'].filter(Boolean).join(' ');
        if (description) mark.setAttribute('aria-describedby', description);
        else mark.removeAttribute('aria-describedby');
        if (item === point) mark.setAttribute('aria-keyshortcuts', 'Alt+Enter');
        else mark.removeAttribute('aria-keyshortcuts');
      }
      else mark.toggleAttribute('data-selected', selected);
    }
  }

  function clearSelection() {
    const focusedNote = document.activeElement === noteAction;
    const point = focusedNote ? selectedPoint() : readoutPoint();
    const focusWasInActions = focusedNote || actions.contains(document.activeElement);
    selectedKey = null;
    selectedClient = null;
    if (focusWasInActions) {
      const previousMark = plot.querySelector(`button[data-point="${points.indexOf(point)}"]`);
      (previousMark ?? clientField.querySelector('.select-trigger')).focus({ preventScroll: true });
    }
    inspectedKey = null;
    showDetail();
  }

  clear.addEventListener('click', clearSelection);
  document.addEventListener('click', event => {
    const target = event.target;
    if (!selectedPoint() || event.defaultPrevented || !(target instanceof Element)) return;
    if (target.closest('#chart-note-dialog, .select-menu') || noteAction.contains(target) || detail.contains(target) ||
        (plot.contains(target) && pointAt(target)) ||
        (card.contains(target) && target.closest('button, input, label, select'))) return;
    clearSelection();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !readoutPoint() ||
      detail.closest('[hidden]') || document.querySelector('dialog[open]') || event.target.closest?.('#assistant, select, input, textarea')) return;
    event.preventDefault();
    clearSelection();
  });

  function render() {
    if (!latest || legendDrag) return;
    renderedSnapshot = latest;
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
    zoomInfo.hidden = !state.zoom;
    if (state.zoom) {
      const { from, until } = state.zoom;
      const firstDay = Date.parse(from);
      const lastDay = Date.parse(until) - dayMs;
      zoomRange.textContent = dateDetail.formatRange(firstDay, lastDay);
      compactZoomRange.textContent = dateTick.formatRange(firstDay, lastDay);
      resetZoom.dataset.tooltip = `Reset chart zoom · ${zoomRange.textContent}`;
    }
    clients = !scatter ? [] : options.group === 'customer' ? points
      : chartData(latest.transactions, regions, asOf, { ...options, group: 'customer' });
    if (!selectedPoint()) selectedKey = null;
    if (!inspectedPoint()) inspectedKey = null;
    if (!clients.some(client => client.key === selectedClient)) selectedClient = null;
    const groupField = controls.group.closest('.chart-field');
    groupField.hidden = scatter;
    controls.group.disabled = scatter;
    clientField.hidden = !scatter;
    scatterSettings.hidden = !scatter;
    for (const axis of scatterAxes) {
      axis.setAttribute('aria-pressed', String(axis.dataset.scatterAxis === scatterAxis()));
      const unavailable = axis.dataset.scatterAxis === 'count' && state.metric === 'count';
      axis.setAttribute('aria-disabled', String(unavailable));
      axis.dataset.tooltip = unavailable ? 'Available with Revenue or Average Deal' : axis.textContent.trim();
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
      button.setAttribute('aria-disabled', String(button.dataset.chartView === 'pie' && state.metric === 'average'));
    }
    controls.displayCurrency.disabled = state.metric === 'count';
    for (const sync of syncControls) sync();
    plot.innerHTML = !points.length ? '<p class="chart-empty">No transactions in this view.</p>'
      : pie ? pieMarkup(points, options) : scatter ? scatterMarkup(points, options, asOf) : plotMarkup(points, options);
    const legend = plot.querySelector('.pie-legend');
    if (legend) {
      const items = [...legend.children];
      legendOrder = enableChartOrder(legend, new Map(items.map(item => [
        item.hasAttribute('data-point') ? `point:${pointAt(item).key}` : 'other', [item],
      ])), `salesroom.pieLegendOrder.${options.group}`, orderStatus, { changingItems: true });
      for (const item of items) item.setAttribute('aria-describedby', 'item-order-help');
    }
    showDetail();
    if (focused !== undefined) {
      restoringMarkFocus = true;
      plot.querySelector(`button[data-point="${points.findIndex(point => point.key === focused)}"]`)?.focus({ preventScroll: true });
      restoringMarkFocus = false;
    }
  }

  function change(key, value) {
    const previousGroup = groupFor();
    state[key] = value;
    if (key === 'period') state.zoom = null;
    if (key === 'metric' && value === 'count') state.scatterAxis = 'date';
    if (key === 'view') selectedSlice = false;
    if (previousGroup !== groupFor() || key === 'view') inspectedKey = null;
    if (previousGroup !== groupFor() || (state.view !== 'scatter' && key !== 'view' && key !== 'displayCurrency')) selectedKey = null;
    putStored(sessionStorage, 'salesroom.chart-options', state);
    render();
  }

  function bindField(control, component) {
    const field = control.closest('.chart-field');
    const sync = createSearchableSelect(control, { openOnLabel: true });
    const trigger = field.querySelector('.select-trigger');
    trigger.setAttribute('aria-describedby', 'chart-control-help');
    bindContextSource(field, component, onAsk, { touch: true, alternateDrop: () => controlOrder.preview(field) });
    trigger.addEventListener('keydown', event => {
      if (event.altKey && event.key === 'Enter') {
        event.preventDefault();
        onAsk(component());
      } else controlOrder.moveWithKeyboard(field, event);
    });
    return sync;
  }

  const syncClient = bindField(clientSelect, () => pointContext(clients.find(item => item.key === selectedClient)) ?? {
    question: 'Tell me', scope: ' about chart controls (Client)', label: 'Client', icon: 'trend',
  });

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
      } else change(key === 'group' && state.view === 'pie' ? 'pieGroupOverride' : key, control.value);
    });
    syncControls.push(bindField(control, () => {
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
    }));
  }
  bindContextSource(viewGroup, target => {
    const button = target.closest('[data-chart-view]');
    if (!button) return null;
    const name = button.textContent.trim();
    return { question: 'Tell me', scope: ` about chart type (${name})`, label: `Chart type · ${name}`, icon: 'trend' };
  }, onAsk, {
    touch: true,
    alternateDrop: target => viewOrder.preview(target.closest('[data-chart-view]')),
  });
  for (const button of views) {
    button.setAttribute('aria-describedby', 'item-order-help');
    button.addEventListener('keydown', event => viewOrder.moveWithKeyboard(button, event));
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') === 'true') return;
      change('view', button.dataset.chartView);
    });
  }

  const axisAt = target => target.closest('[data-scatter-axis]');
  bindContextSource(axisGroup, target => {
    const axis = axisAt(target);
    if (!axis) return null;
    const name = axis.textContent.trim();
    return { question: 'Tell me', scope: ' about chart type (Scatter)', label: `X-Axis · ${name}`, icon: 'trend' };
  }, onAsk, { touch: true, alternateDrop: target => axisOrder.preview(axisAt(target)) });
  for (const axis of scatterAxes) {
    axis.setAttribute('aria-describedby', 'item-order-help');
    axis.addEventListener('keydown', event => axisOrder.moveWithKeyboard(axis, event));
    axis.addEventListener('click', () => {
      if (axis.getAttribute('aria-disabled') !== 'true') change('scatterAxis', axis.dataset.scatterAxis);
    });
  }

  clientSelect.addEventListener('change', () => {
    selectedClient = clientSelect.value || null;
    selectedKey = null;
    inspectedKey = null;
    showDetail();
  });

  const pointAt = target => points[Number(target.closest?.('[data-point]')?.dataset.point)];
  bindChartZoom(plot, () => points.map(point => point.filters), zoom => {
    if (zoom.from === state.zoom?.from && zoom.until === state.zoom?.until) return;
    change('zoom', zoom);
  });
  resetZoom.addEventListener('click', () => {
    change('zoom', null);
    controls.period.parentElement.querySelector('.select-trigger').focus({ preventScroll: true });
  });
  const draggedPie = enablePieRotation(plot, positionNoteAction);
  function selectMark(mark, point) {
    selectedKey = point?.key ?? null;
    selectedSlice = Boolean(mark.closest('.pie-slices'));
    if (state.view === 'scatter') selectedClient = point?.label ?? null;
    inspectedKey = null;
    showDetail();
  }

  plot.addEventListener('click', event => {
    if (draggedPie() && event.target.closest('.pie-slices')) return;
    const point = pointAt(event.target);
    if (!point) return;
    const deselect = selectedKey === point.key || (state.view === 'scatter' && !point.date && selectedClient === point.label);
    selectMark(event.target, deselect ? null : point);
  });
  plot.addEventListener('contextmenu', event => {
    const point = pointAt(event.target);
    if (!point) return;
    event.preventDefault();
    selectMark(event.target, point);
  });
  for (const eventName of ['pointerover', 'focusin']) {
    plot.addEventListener(eventName, event => {
      const point = pointAt(event.target);
      if (!point || point.key === inspectedKey || (eventName === 'focusin' && restoringMarkFocus)) return;
      inspectedKey = point.key;
      showReadout();
    });
  }
  const pointContext = point => point && {
    ...chartQuestion(state.metric, point.filters),
    label: point.date ? `${point.label} · ${dateTick.format(Date.parse(point.date))}` : point.label,
    chartPoint: points.includes(point) ? noteKey(point) : undefined,
  };
  bindContextSource(plot, target => {
    if (target.closest('.pie-slices')) return null;
    return pointContext(pointAt(target)) ?? (target.closest('.pie-key') && {
      question: 'Tell me', scope: ' about chart type (Pie)', label: 'Other · Pie', icon: 'trend',
    });
  }, onAsk, {
    touch: target => Boolean(target.closest('.pie-key')),
    alternateDrop(target) {
      const item = target.closest('.pie-key');
      if (!item) return;
      const drag = legendOrder.preview(item);
      if (!drag) return;
      legendDrag = true;
      return {
        preview(point, dropped) {
          drag.preview(point, dropped);
          positionNoteAction();
        },
        finish(point, dropped) {
          drag.finish(point, dropped);
          positionNoteAction();
          legendDrag = false;
          if (renderedSnapshot !== latest) requestAnimationFrame(render);
        },
      };
    },
  });
  plot.addEventListener('keydown', event => {
    if (event.altKey && event.key === 'Enter' && pointAt(event.target) === selectedPoint() && !noteAction.hidden) {
      event.preventDefault();
      noteAction.click();
      return;
    }
    const item = event.target.closest('.pie-key');
    if (item) {
      legendOrder.moveWithKeyboard(item, event);
      positionNoteAction();
    }
  });
  viewSales.addEventListener('click', () => {
    const point = readoutPoint();
    if (point) onFilter(point.filters);
  });
  ask.addEventListener('click', () => {
    const context = pointContext(readoutPoint());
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
