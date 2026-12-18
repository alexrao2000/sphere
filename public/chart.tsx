import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ChartPlot, dateDetail, dateTick, formatChartValue as format, transactionCount, type ChartPoint, type ChartView } from './chart-plots.tsx';
import { dayMs } from '../shared/dates.ts';
import { bindContextSource, type ContextDrop, type DragContext } from './context-drag.ts';
import { marketByName, markets } from '../shared/markets.ts';
import { continents } from '../shared/geography.ts';
import { rates, type Currency } from '../shared/money.ts';
import { createSearchableSelect } from './searchable-select.tsx';
import { arrangeItems, loadItemOrder, moveItem, previewItemOrder } from './item-order.ts';
import { chartData, chartQuestion, isTimeGroup, type ChartOptions, type DateRange } from '../shared/chart-data.ts';
import { createChartNotes } from './chart-notes.ts';
import { bindChartZoom } from './chart-zoom.ts';
import { getStored, icon, putStored, requireElement } from './ui.ts';

import type { TransactionFilters } from '../shared/filters.ts';
import type { RegionSnapshot } from './regions.tsx';
import type { summarize } from '../shared/dashboard-data.ts';

type Geography = { continent: string; region: string; country: string };
type ChartState = Omit<ChartOptions, 'zoom'> & Geography & { view: ChartView; scatterAxis: 'date' | 'count'; displayCurrency: Currency;
  zoom?: DateRange | null; pieGroupOverride?: ChartOptions['group'] | null };
export type ChartSnapshot = RegionSnapshot & { asOf?: string; analytics: ReturnType<typeof summarize> };
type ChartActions = {
  onFilter(filters: TransactionFilters): void; onAsk(context: ContextDrop): unknown;
  onGeographyChange(selection: Partial<Geography>): unknown;
};
type Lens = { x: number; y: number; width: number; height: number };

const defaults: ChartState = { view: 'bar', metric: 'revenue', group: 'week', scatterAxis: 'date', period: '12', continent: '', region: '', country: '', displayCurrency: 'USD' };
function enablePieRotation(plot: HTMLElement, onRotate: () => void) {
  let angle = 0;
  let dragged = false;
  plot.addEventListener('pointerdown', event => {
    dragged = false;
    const pie = event.target instanceof Element ? event.target.closest('.pie-slices') : null;
    if (!pie || !event.isPrimary || event.button !== 0) return;
    const session = new AbortController();
    const { signal } = session;
    const box = pie.getBoundingClientRect();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const bearing = (point: PointerEvent) => Math.hypot(point.clientX - x, point.clientY - y) < 8 ? null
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
    for (const type of ['pointerup', 'pointercancel'] as const) {
      window.addEventListener(type, end => { if (event.pointerId === end.pointerId) finish(); }, { signal });
    }
    window.addEventListener('blur', finish, { signal });
  });
  return () => dragged;
}

function enableChartOrder(container: HTMLElement, groups: Map<string, HTMLElement[]>, storageKey: string, status: HTMLElement, { changingItems = false } = {}) {
  const keyByItem = new Map([...groups].flatMap(([key, items]) => items.map(item => [item, key] as const)));
  const visibleItems = () => [...container.children].filter((item): item is HTMLElement => item instanceof HTMLElement && !item.hidden);
  const arrange = (keys: readonly string[]) => arrangeItems(container, keys.flatMap(key => groups.get(key) ?? []));
  arrange(loadItemOrder(storageKey, [...groups.keys()], { changingItems }));

  function save(item: HTMLElement, items: readonly HTMLElement[]) {
    const keys = items.flatMap(element => keyByItem.get(element) ?? []);
    arrange(keys);
    putStored(localStorage, storageKey, keys);
    const label = item.querySelector('label, .pie-label')?.textContent ?? (item.textContent ?? '').trim();
    status.textContent = `${label} moved to position ${items.indexOf(item) + 1} of ${items.length}.`;
  }

  return {
    preview(item: HTMLElement | null) {
      if (!item) return null;
      return previewItemOrder(item, visibleItems(), items => save(item, items));
    },
    moveWithKeyboard(item: HTMLElement, event: KeyboardEvent) {
      if (!event.altKey) return;
      const columns = getComputedStyle(container).gridTemplateColumns.split(' ').length;
      const directions: Record<string, number | undefined> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns };
      const shift = directions[event.key];
      if (!shift) return;
      event.preventDefault();
      const items = visibleItems();
      const index = items.indexOf(item);
      const next = moveItem(items, index, index + shift);
      if (next === items) return;
      save(item, next);
      if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
    },
  };
}

export function createChart({ onFilter, onAsk, onGeographyChange }: ChartActions) {
  const { pieGroup: savedPieGroup, pieGroupOverride = savedPieGroup === 'region' ? null : savedPieGroup, ...saved } =
    getStored<Partial<ChartState> & { pieGroup?: ChartOptions['group'] }>(sessionStorage, 'salesroom.chart-options', {}) ?? {};
  const state: ChartState = { ...defaults, ...saved };
  const plot = requireElement('#revenue-plot');
  const plotRoot = createRoot(plot);
  let renderKey = 0;
  const controls = {
    metric: requireElement<HTMLSelectElement>('#chart-metric'), group: requireElement<HTMLSelectElement>('#chart-group'),
    period: requireElement<HTMLSelectElement>('#chart-period-select'), region: requireElement<HTMLSelectElement>('#chart-region'), country: requireElement<HTMLSelectElement>('#chart-country'),
    displayCurrency: requireElement<HTMLSelectElement>('#chart-currency'),
  };
  const initialMarket = marketByName.get(state.country);
  if (!continents.some(value => value === state.continent)) state.continent = initialMarket?.continent || '';
  controls.region.append(...continents.map(continent => new Option(continent, continent)));
  const syncControls: Array<() => void> = [];
  controls.country.append(...markets.map(market => new Option(market.name, market.name)));
  controls.displayCurrency.replaceChildren(...Object.keys(rates).map(code => new Option(code, code)));
  const viewGroup = requireElement('#chart-views');
  const views = Array.from(viewGroup.querySelectorAll<HTMLButtonElement>('[data-chart-view]'));
  if (!views.some(button => button.dataset.chartView === state.view)) state.view = defaults.view;
  state.pieGroupOverride = [...controls.group.options].some(option => option.value === pieGroupOverride && !isTimeGroup(option.value))
    ? pieGroupOverride ?? null : null;
  if (state.view === 'pie' && state.metric === 'average') state.metric = defaults.metric;
  const detail = requireElement('#chart-detail');
  const readout = requireElement('#chart-readout');
  const comparison = readout.cloneNode(true) as HTMLElement;
  comparison.id = 'chart-compare-readout';
  comparison.hidden = true;
  comparison.setAttribute('aria-label', 'Preview point');
  for (const node of comparison.querySelectorAll('[id]')) node.removeAttribute('id');
  readout.after(comparison);
  const readoutParts = (output: HTMLElement) => ({
    mode: requireElement('[data-readout-part=mode]', output),
    label: requireElement('[data-readout-part=label]', output),
    value: requireElement('[data-readout-part=value]', output),
    metric: requireElement('[data-readout-part=metric]', output),
    metricName: requireElement('[data-readout-part=metricName]', output),
    date: requireElement<HTMLTimeElement>('[data-readout-part=date]', output),
    dateFull: requireElement('[data-readout-part=dateFull]', output),
    dateShort: requireElement('[data-readout-part=dateShort]', output),
    count: requireElement('[data-readout-part=count]', output),
    countValue: requireElement('[data-readout-part=countValue]', output),
    countUnit: requireElement('[data-readout-part=countUnit]', output),
  });
  const primaryParts = readoutParts(readout);
  const comparisonParts = readoutParts(comparison);
  comparisonParts.mode.textContent = 'Preview';
  comparisonParts.mode.hidden = false;
  const actions = requireElement('#chart-detail-actions');
  const clear = requireElement('#chart-clear');
  const noteAction = requireElement('#chart-note-action');
  const card = requireElement('.revenue-card:has(#revenue-plot)');
  const zoomInfo = requireElement('#chart-zoom');
  const zoomRange = requireElement('#chart-zoom-range');
  const compactZoomRange = requireElement('#chart-zoom-compact');
  const resetZoom = requireElement('#chart-zoom-reset');
  const viewSales = requireElement('#chart-view-sales');
  const ask = requireElement('#chart-ask');
  const clientField = requireElement('#scatter-client-field');
  const clientSelect = requireElement<HTMLSelectElement>('#scatter-client');
  const controlGroup = requireElement('.chart-controls:has(#chart-group)');
  const fields = new Map<string, HTMLElement[]>();
  for (const field of controlGroup.querySelectorAll<HTMLElement>(':scope > .chart-field')) {
    if (field !== clientField) fields.set(requireElement('select', field).id, [field]);
  }
  fields.get(controls.group.id)?.push(clientField);
  const orderStatus = requireElement('#chart-order-status');
  const controlOrder = enableChartOrder(controlGroup, fields, 'salesroom.chartControlOrder', orderStatus);
  const viewOrder = enableChartOrder(viewGroup, new Map(views.map(button => [button.dataset.chartView ?? '', [button]])),
    'salesroom.chartViewOrder', orderStatus);
  const scatterSettings = requireElement('#scatter-axis-setting');
  const axisGroup = requireElement('.scatter-axis-choices', scatterSettings);
  const scatterAxes = Array.from(axisGroup.querySelectorAll<HTMLButtonElement>('[data-scatter-axis]'));
  const axisOrder = enableChartOrder(axisGroup, new Map(scatterAxes.map(axis => [axis.dataset.scatterAxis ?? '', [axis]])),
    'salesroom.scatterAxisOrder', orderStatus);
  const notes = createChartNotes({
    onChange: showDetail,
    getAnchor() {
      const mark = noteMark();
      return mark && noteAnchorBounds(mark);
    },
    onOutsideDismiss: clearSelection,
  });
  let latest: ChartSnapshot | null = null;
  let renderedSnapshot: ChartSnapshot | null = null;
  let legendDrag = false;
  let legendOrder: ReturnType<typeof enableChartOrder> | undefined;
  let points: ChartPoint[] = [];
  let clients: ChartPoint[] = [];
  let selectedKey: string | null = null;
  let selectedClient: string | null = null;
  let selectedSlice = false;
  let inspectedKey: string | null = null;
  let restoringMarkFocus = false;
  let refractedDots = new Set<HTMLElement>();
  let regions: string[] | undefined;

  const scatterAxis = () => state.scatterAxis === 'count' && state.metric !== 'count' ? 'count' : 'date';
  const pieGroup = () => state.pieGroupOverride ?? (state.region || state.continent || state.country ? 'customer'
    : isTimeGroup(state.group) ? 'region' : state.group);
  const groupFor = (): ChartOptions['group'] => state.view === 'scatter' ? (scatterAxis() === 'date' ? 'customer-day' : 'customer')
    : state.view === 'pie' ? pieGroup() : state.group;
  const selectedPoint = (): ChartPoint | undefined => points.find(item => item.key === selectedKey);
  const selectedScope = () => selectedPoint() ?? clients.find(item => item.key === selectedClient);
  const inspectedPoint = () => points.find(item => item.key === inspectedKey);
  const readoutPoint = () => selectedScope() ?? inspectedPoint();
  const noteKey = (point?: ChartPoint) => point && JSON.stringify([
    groupFor(), state.metric, state.period, state.zoom ?? null, state.continent, state.region, state.country, point.key,
  ]);

  function refractNoteDots(lens?: Lens, anchor?: Element) {
    const shifts = new Map<HTMLElement, [number, number]>();
    if (lens) {
      const { x, y, width, height } = lens;
      const centerX = x + width / 2;
      const centerY = y + height / 2;
      for (const dot of plot.querySelectorAll<HTMLElement>('.line-point')) {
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

  function noteAnchorBounds(mark: Element, bounds = mark.getBoundingClientRect()) {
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

  function renderReadout(parts: ReturnType<typeof readoutParts>, point: ChartPoint) {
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
      for (const mark of plot.querySelectorAll<HTMLElement>(`[data-point="${points.indexOf(inspected)}"]`)) mark.dataset.chartPreview = '';
    }
    detail.hidden = !point;
    detail.toggleAttribute('data-comparing', comparing);
    comparison.hidden = !comparing;
    primaryParts.mode.hidden = !comparing;
    if (point) renderReadout(primaryParts, point);
    if (comparing && inspected) renderReadout(comparisonParts, inspected);
    actions.hidden = !point;
    const clearLabel = selected ? 'Clear chart selection' : 'Close chart details';
    clear.setAttribute('aria-label', clearLabel);
    clear.dataset.tooltip = `${clearLabel} (Esc)`;
    notes.show(point && points.includes(point) ? noteKey(point) : undefined);
  }

  function showDetail() {
    showReadout();
    const point = selectedPoint();
    notes.select(point && {
      key: noteKey(point)!,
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
      const item = points[Number(mark.getAttribute('data-point') ?? NaN)];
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
      const previousMark = point && plot.querySelector<HTMLButtonElement>(`button[data-point="${points.indexOf(point)}"]`);
      (previousMark ?? clientField.querySelector<HTMLButtonElement>('.select-trigger'))?.focus({ preventScroll: true });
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
      detail.closest('[hidden]') || document.querySelector('dialog[open]') || (event.target instanceof Element && event.target.closest('#assistant, select, input, textarea'))) return;
    event.preventDefault();
    clearSelection();
  });

  function render() {
    if (!latest || legendDrag) return;
    renderedSnapshot = latest;
    const focusedElement = document.activeElement;
    const focused = focusedElement && plot.contains(focusedElement) ? pointAt(focusedElement)?.key : undefined;
    const nextRegions = Object.keys(latest.analytics.regions);
    if (!regions) {
      regions = nextRegions;
      controls.region.append(...regions.map(region => new Option(region, region)));
      if (!regions.includes(state.region)) state.region = '';
    }
    const pie = state.view === 'pie';
    const scatter = state.view === 'scatter';
    const options = { ...state, group: groupFor(), zoom: state.zoom ?? undefined };
    const asOf = latest.asOf ?? new Date().toISOString();
    points = chartData(latest.transactions, regions, asOf, options);
    zoomInfo.hidden = !state.zoom;
    if (state.zoom) {
      const { from, until } = state.zoom;
      const firstDay = Date.parse(from ?? until);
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
    const groupField = requireElement('.chart-field:has(#chart-group)', controlGroup);
    groupField.hidden = scatter;
    controls.group.disabled = scatter;
    clientField.hidden = !scatter;
    scatterSettings.hidden = !scatter;
    for (const axis of scatterAxes) {
      axis.setAttribute('aria-pressed', String(axis.dataset.scatterAxis === scatterAxis()));
      const unavailable = axis.dataset.scatterAxis === 'count' && state.metric === 'count';
      axis.setAttribute('aria-disabled', String(unavailable));
      axis.dataset.tooltip = unavailable ? 'Available with Revenue or Average Deal' : (axis.textContent ?? '').trim();
    }
    if (scatter) updateClientOptions();
    else {
      clientSelect.disabled = true;
      syncClient();
    }
    controls.group.value = options.group;
    for (const option of controls.group.options) option.disabled = pie && isTimeGroup(option.value);
    requireElement<HTMLOptionElement>('[value=average]', controls.metric).disabled = pie;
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
    flushSync(() => plotRoot.render(<ChartPlot key={++renderKey} points={points} options={options} asOf={asOf} />));
    const legend = plot.querySelector<HTMLElement>('.pie-legend');
    if (legend) {
      const items = Array.from(legend.querySelectorAll<HTMLElement>(':scope > .pie-key'));
      legendOrder = enableChartOrder(legend, new Map(items.map(item => [
        item.hasAttribute('data-point') ? `point:${pointAt(item)?.key}` : 'other', [item],
      ])), `salesroom.pieLegendOrder.${options.group}`, orderStatus, { changingItems: true });
      for (const item of items) item.setAttribute('aria-describedby', 'item-order-help');
    }
    showDetail();
    if (focused !== undefined) {
      restoringMarkFocus = true;
      plot.querySelector<HTMLButtonElement>(`button[data-point="${points.findIndex(point => point.key === focused)}"]`)?.focus({ preventScroll: true });
      restoringMarkFocus = false;
    }
  }

  function change<Key extends keyof ChartState>(key: Key, value: ChartState[Key]) {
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

  function bindField(control: HTMLSelectElement, component: () => DragContext) {
    const field = requireElement(`.chart-field:has(#${control.id})`, controlGroup);
    const sync = createSearchableSelect(control, { openOnLabel: true });
    const trigger = requireElement<HTMLButtonElement>('.select-trigger', field);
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

  const controlKeys = Object.keys(controls) as (keyof typeof controls)[];
  for (const key of controlKeys) {
    const control = controls[key];
    if ([...control.options].some(option => option.value === state[key])) control.value = state[key];
    else if (key !== 'region') Object.assign(state, { [key]: defaults[key] });
    control.addEventListener('change', () => {
      if (key === 'country') {
        const country = control.value;
        onGeographyChange({
          country, continent: marketByName.get(country)?.continent || state.continent,
          region: country === state.country ? state.region : '',
        });
      } else if (key === 'region') {
        const value = control.value;
        const usTerritory = state.country === 'United States' && value && value !== 'International' && regions?.includes(value);
        onGeographyChange(continents.some(continent => continent === value) ? { continent: value }
          : { region: value, country: usTerritory ? state.country : '' });
      } else {
        const target = key === 'group' && state.view === 'pie' ? 'pieGroupOverride' : key;
        change(target, control.value as ChartState[typeof target]);
      }
    });
    syncControls.push(bindField(control, () => {
      const title = control.labels?.[0]?.textContent?.trim();
      const value = control.selectedOptions[0]?.textContent;
      const label = [title, value].filter(Boolean).join(' · ');
      if ((key === 'region' || key === 'country') && control.value) {
        const continent = continents.some(continent => continent === control.value);
        const scoped = key === 'region' && state.country === 'United States' && !continent && control.value !== 'International';
        const filters = { [continent ? 'continent' : key]: control.value, ...(scoped && { country: state.country }) };
        return { ...chartQuestion(state.metric, filters), label, icon: 'globe' };
      }
      return { question: 'Tell me', scope: ` about chart controls (${label})`, label, icon: 'trend' };
    }));
  }
  bindContextSource(viewGroup, target => {
    const button = target.closest<HTMLButtonElement>('[data-chart-view]');
    if (!button) return null;
    const name = (button.textContent ?? '').trim();
    return { question: 'Tell me', scope: ` about chart type (${name})`, label: `Chart type · ${name}`, icon: 'trend' };
  }, onAsk, {
    touch: true,
    alternateDrop: target => viewOrder.preview(target.closest<HTMLButtonElement>('[data-chart-view]')),
  });
  for (const button of views) {
    button.setAttribute('aria-describedby', 'item-order-help');
    button.addEventListener('keydown', event => viewOrder.moveWithKeyboard(button, event));
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') === 'true') return;
      change('view', button.dataset.chartView as ChartView);
    });
  }

  const axisAt = (target: Element) => target.closest<HTMLButtonElement>('[data-scatter-axis]');
  bindContextSource(axisGroup, target => {
    const axis = axisAt(target);
    if (!axis) return null;
    const name = (axis.textContent ?? '').trim();
    return { question: 'Tell me', scope: ' about chart type (Scatter)', label: `X-Axis · ${name}`, icon: 'trend' };
  }, onAsk, { touch: true, alternateDrop: target => axisOrder.preview(axisAt(target)) });
  for (const axis of scatterAxes) {
    axis.setAttribute('aria-describedby', 'item-order-help');
    axis.addEventListener('keydown', event => axisOrder.moveWithKeyboard(axis, event));
    axis.addEventListener('click', () => {
      if (axis.getAttribute('aria-disabled') !== 'true') change('scatterAxis', axis.dataset.scatterAxis === 'count' ? 'count' : 'date');
    });
  }

  clientSelect.addEventListener('change', () => {
    selectedClient = clientSelect.value || null;
    selectedKey = null;
    inspectedKey = null;
    showDetail();
  });

  function pointAt(target: EventTarget | null): ChartPoint | undefined {
    const index = target instanceof Element ? target.closest('[data-point]')?.getAttribute('data-point') : undefined;
    return index == null ? undefined : points[Number(index)];
  }
  bindChartZoom(plot, () => points.map(point => point.filters), zoom => {
    if (zoom.from === state.zoom?.from && zoom.until === state.zoom?.until) return;
    change('zoom', zoom);
  });
  resetZoom.addEventListener('click', () => {
    change('zoom', null);
    controls.period.parentElement?.querySelector<HTMLButtonElement>('.select-trigger')?.focus({ preventScroll: true });
  });
  const draggedPie = enablePieRotation(plot, positionNoteAction);
  function selectMark(mark: Element, point: ChartPoint | null) {
    selectedKey = point?.key ?? null;
    selectedSlice = Boolean(mark.closest('.pie-slices'));
    if (state.view === 'scatter') selectedClient = point?.label ?? null;
    inspectedKey = null;
    showDetail();
  }

  plot.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    if (draggedPie() && event.target.closest('.pie-slices')) return;
    const point = pointAt(event.target);
    if (!point) return;
    const deselect = selectedKey === point.key || (state.view === 'scatter' && !point.date && selectedClient === point.label);
    selectMark(event.target, deselect ? null : point);
  });
  plot.addEventListener('contextmenu', event => {
    if (!(event.target instanceof Element)) return;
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
  const pointContext = (point?: ChartPoint) => point && {
    ...chartQuestion(state.metric, point.filters),
    label: point.date ? `${point.label} · ${dateTick.format(Date.parse(point.date))}` : point.label,
    chartPoint: points.includes(point) ? noteKey(point) : undefined,
  };
  bindContextSource(plot, target => {
    if (target.closest('.pie-slices')) return null;
    return pointContext(pointAt(target)) ?? (target.closest<HTMLElement>('.pie-key') && {
      question: 'Tell me', scope: ' about chart type (Pie)', label: 'Other · Pie', icon: 'trend',
    });
  }, onAsk, {
    touch: target => Boolean(target.closest<HTMLElement>('.pie-key')),
    alternateDrop(target) {
      const item = target.closest<HTMLElement>('.pie-key');
      if (!item) return;
      const drag = legendOrder?.preview(item);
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
    if (!(event.target instanceof Element)) return;
    if (event.altKey && event.key === 'Enter' && pointAt(event.target) === selectedPoint() && !noteAction.hidden) {
      event.preventDefault();
      noteAction.click();
      return;
    }
    const item = event.target.closest<HTMLElement>('.pie-key');
    if (item) {
      legendOrder?.moveWithKeyboard(item, event);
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
    setGeography({ continent = '', region = '', country = '' }: Partial<Geography>) {
      if (state.continent === continent && state.region === region && state.country === country) return;
      Object.assign(state, { continent, region });
      change('country', country);
    },
    update(snapshot: ChartSnapshot) { latest = snapshot; render(); },
  };
}
