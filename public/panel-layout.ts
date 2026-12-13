import { getStored, putStored, requireElement } from './ui.ts';

type DashboardRow = 'metrics' | 'activity' | 'transactions';
type PanelHeight = DashboardRow | 'docked';
type SizeKey = PanelHeight | 'start' | 'end' | 'top' | 'columns';
type Sizes = Partial<Record<SizeKey, number>>;
type Update = (delta: number) => Sizes;
type Drag = { id: number; x: number; y: number; updateX?: Update; updateY?: Update; changes?: Sizes };

const storageKey = 'salesroom.panelSizes';
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const horizontalEdges: readonly string[] = ['left', 'right'];
const verticalEdges: readonly string[] = ['top', 'bottom'];
const minTopOffset = -12;
const maxTopOffset = 140;

export function enableDashboardResizing() {
  const layout = requireElement('#dashboard-content');
  const overview = requireElement('#overview-page');
  const chart = requireElement('.revenue-card', layout);
  const split = requireElement('#chat-split');
  const table = requireElement('.table-scroll', layout);
  const twoColumns = matchMedia('(min-width: 821px)');
  const saved = getStored<Sizes>(localStorage, storageKey, {}) ?? {};
  const sizes = {
    metrics: { element: requireElement('#metrics'), property: '--metrics-height', min: 105, max: 360 },
    activity: { element: requireElement('#revenue-plot'), property: '--plot-height', min: 115, max: 520 },
    docked: { element: split, property: '--docked-height', min: 290, max: 740 },
    transactions: { element: table, property: '--table-height', min: 125, max: 660 },
  };

  function apply(key: SizeKey, value: number | undefined) {
    if (key === 'start' || key === 'end' || key === 'top') {
      const property = `--overview-${key}`;
      if (value === undefined) overview.style.removeProperty(property);
      else overview.style.setProperty(property, `${value}px`);
    } else if (key === 'columns') {
      if (value === undefined) layout.style.removeProperty('--sidebar-width');
      else layout.style.setProperty('--sidebar-width', `${value * 100}%`);
    } else {
      const { property, min, max } = sizes[key];
      if (value === undefined) layout.style.removeProperty(property);
      else layout.style.setProperty(property, `${clamp(value, min, max)}px`);
    }
  }

  for (const key of [...Object.keys(sizes), 'columns', 'start', 'end', 'top'] as SizeKey[]) {
    if (Number.isFinite(saved[key])) apply(key, saved[key]);
  }
  function save(changes: Sizes) {
    for (const [key, value] of (Object.entries(changes) as Array<[SizeKey, number | undefined]>)) {
      if (value === undefined) delete saved[key];
      else saved[key] = value;
    }
    putStored(localStorage, storageKey, saved);
  }

  function applyChanges(changes: Sizes) {
    for (const [key, value] of (Object.entries(changes) as Array<[SizeKey, number | undefined]>)) apply(key, value);
  }

  const chartHeightKey = () => split.hidden ? 'activity' : 'docked';
  const heightKey = (row: DashboardRow): PanelHeight => row === 'activity' ? chartHeightKey() : row;

  function previousHeightKey(row: DashboardRow): PanelHeight | 'top' {
    const rows = [...layout.querySelectorAll<HTMLElement>('[data-layout-row]')];
    const index = rows.findIndex(panel => panel.dataset.layoutRow === row);
    return index > 0 ? heightKey(rows[index - 1].dataset.layoutRow as DashboardRow) : 'top';
  }

  function measureHeight(key: PanelHeight | 'top') {
    if (key === 'top') {
      const offset = parseFloat(getComputedStyle(overview).getPropertyValue('--overview-top')) || 0;
      return { height: offset, min: minTopOffset, max: maxTopOffset };
    }
    const { element, min, max } = sizes[key];
    const growth = key === 'docked' ? parseFloat(getComputedStyle(split).getPropertyValue('--draft-growth')) || 0 : 0;
    const contentMin = key === 'docked' ? chart.offsetHeight - sizes.activity.element.offsetHeight + 152 - growth : min;
    return { height: element.offsetHeight - growth, min: Math.max(min, contentMin), max };
  }

  function measure(key: SizeKey): Update {
    if (key === 'columns') {
      const gap = parseFloat(getComputedStyle(layout).columnGap);
      const width = layout.clientWidth;
      const sideMin = split.hidden ? 255 : 332;
      const sideMax = Math.max(sideMin, Math.min(width * .52, width - gap - 420));
      const side = width - gap - chart.offsetWidth;
      return dx => ({ columns: clamp(side - dx, sideMin, sideMax) / width });
    }
    if (key === 'start' || key === 'end') {
      const style = getComputedStyle(overview);
      const start = parseFloat(style.marginInlineStart);
      const end = parseFloat(style.marginInlineEnd);
      const available = overview.offsetWidth + start + end;
      const minWidth = parseFloat(style.getPropertyValue('--overview-min-width'));
      const clearance = parseFloat(style.getPropertyValue('--overview-edge-clearance'));
      const room = Math.max(0, available - minWidth);
      const parent = overview.parentElement;
      const padding = parent ? parseFloat(getComputedStyle(parent).paddingInlineStart) : 0;
      const min = -Math.max(0, padding - clearance);
      return key === 'start'
        ? dx => ({ start: clamp(start + dx, min, room - end), end })
        : dx => ({ start, end: clamp(end - dx, min, room - start) });
    }
    const { height, min, max } = measureHeight(key);
    return dy => ({ [key]: clamp(height + dy, min, max) });
  }

  function measureTop(row: DashboardRow): Update {
    const above = previousHeightKey(row);
    const current = heightKey(row);
    const neighbor = measureHeight(above);
    const panel = measureHeight(current);
    const min = Math.max(neighbor.min - neighbor.height, panel.height - panel.max);
    const max = Math.min(neighbor.max - neighbor.height, panel.height - panel.min);
    return dy => {
      const shift = clamp(dy, min, max);
      return { [above]: neighbor.height + shift, [current]: panel.height - shift };
    };
  }

  function horizontalKey(handle: HTMLElement, side: string | undefined): SizeKey {
    if (twoColumns.matches && handle.parentElement) {
      const style = getComputedStyle(handle.parentElement);
      if (side === 'left' && style.gridColumnStart === '2') return 'columns';
      if (side === 'right' && style.gridColumnStart === '1' && style.gridColumnEnd !== '-1') return 'columns';
    }
    return side === 'left' ? 'start' : 'end';
  }

  const panels: Array<[HTMLElement, string, DashboardRow?]> = [
    [requireElement('.metric-section', layout), 'regional metrics', 'metrics'],
    [chart, 'Activity', 'activity'],
    [requireElement('#globe-stage'), 'globe area'],
    [split, 'docked chat', 'activity'],
    [requireElement('#transactions'), 'Transactions', 'transactions'],
  ];
  for (const [panel, label, row] of panels) {
    for (const edge of horizontalEdges) {
      addEdge(panel, edge, edge, label, 'Left and Right');
      if (row) {
        for (const vertical of verticalEdges) {
          const corner = document.createElement('span');
          corner.className = 'panel-resize';
          corner.dataset.panelResize = row;
          corner.dataset.panelEdge = `${vertical}-${edge}`;
          corner.setAttribute('aria-hidden', 'true');
          panel.append(corner);
        }
      }
    }
    if (row && row !== 'transactions') addEdge(panel, 'top', row, label, 'Up and Down');
  }

  function addEdge(panel: HTMLElement, edge: string, type: string, label: string, arrows: string) {
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'panel-resize ds-focus';
    handle.dataset.panelResize = type;
    handle.dataset.panelEdge = edge;
    handle.setAttribute('aria-label', `Resize ${label} from the ${edge}`);
    handle.title = `Drag or use ${arrows} to resize. Press Enter to reset.`;
    panel.append(handle);
  }

  let drag: Drag | undefined;
  for (const handle of layout.querySelectorAll<HTMLElement>('[data-panel-resize]')) {
    const edges = (handle.dataset.panelEdge ?? 'bottom').split('-');
    const horizontal = edges.find(edge => horizontalEdges.includes(edge));
    const vertical = edges.find(edge => verticalEdges.includes(edge));
    const row = (handle.dataset.panelResize === 'transaction-top' ? 'transactions' : handle.dataset.panelResize) as DashboardRow;
    const top = vertical === 'top';
    const updateX = () => measure(horizontalKey(handle, horizontal));
    const updateY = () => top ? measureTop(row) : measure(heightKey(row));
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      event.preventDefault();
      drag = {
        id: event.pointerId, x: event.clientX, y: event.clientY,
        updateX: horizontal ? updateX() : undefined, updateY: vertical ? updateY() : undefined,
      };
      handle.setPointerCapture(drag.id);
      layout.dataset.resizing = '';
    });
    handle.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!dx && !dy && !drag.changes) return;
      drag.changes = { ...drag.updateX?.(dx), ...drag.updateY?.(dy) };
      applyChanges(drag.changes);
    });
    handle.addEventListener('lostpointercapture', event => {
      if (drag?.id !== event.pointerId) return;
      if (drag.changes) save(drag.changes);
      drag = undefined;
      delete layout.dataset.resizing;
    });
    handle.addEventListener('keydown', event => {
      const arrows = horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      const direction = arrows.indexOf(event.key);
      if (direction < 0) return;
      event.preventDefault();
      const changes = (horizontal ? updateX() : updateY())(direction === 0 ? -24 : 24);
      applyChanges(changes);
      save(changes);
    });
    handle.addEventListener('click', event => {
      if (event.detail !== 0) return;
      const key = horizontal ? horizontalKey(handle, horizontal) : heightKey(row);
      const changes = top ? { [previousHeightKey(row)]: undefined, [key]: undefined } : { [key]: undefined };
      applyChanges(changes);
      save(changes);
    });
  }
}
