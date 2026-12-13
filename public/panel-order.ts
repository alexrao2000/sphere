import { arrangeItems, loadItemOrder, moveItem } from './item-order.ts';
import { putStored, requireElement } from './ui.ts';

const storageKey = 'salesroom.panelOrder';

export function enableDashboardOrdering(layout: HTMLElement) {
  const reset = requireElement('#reset-panel-order');
  const status = requireElement('#panel-order-status');
  const globe = requireElement('#globe-stage');
  const dock = requireElement('#chat-split');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const labels: Record<string, string> = { metrics: 'Regional metrics', activity: 'Activity', transactions: 'Transactions' };
  const panels = new Map<string, HTMLElement>();
  for (const panel of layout.querySelectorAll<HTMLElement>('[data-layout-row]')) {
    if (panel.dataset.layoutRow) panels.set(panel.dataset.layoutRow, panel);
  }
  const defaults = [...panels.keys()];
  const saved = loadItemOrder(storageKey, defaults);
  const handles = new Map<string, HTMLElement>();
  let order: readonly string[] = defaults;
  let displayed: readonly string[] = defaults;
  let animations: Animation[] = [];
  let dragging = false;

  function place(next: readonly string[], animate = false) {
    if (next.every((id, index) => displayed[index] === id)) return;
    const positions = animate && !reducedMotion.matches
      ? [...panels.values(), globe, dock].filter(panel => panel.getClientRects().length)
        .map(panel => [panel, panel.getBoundingClientRect().top] as const)
      : [];
    for (const animation of animations) animation.cancel();
    displayed = next;
    const metrics = next.indexOf('metrics') + 1;
    const activity = next.indexOf('activity') + 1;
    const together = Math.abs(metrics - activity) === 1;
    layout.style.setProperty('--globe-row', String(together ? Math.min(metrics, activity) : activity));
    layout.style.setProperty('--globe-span', together ? '2' : '1');
    next.forEach((id, index) => layout.style.setProperty(`--${id}-row`, String(index + 1)));
    animations = positions.flatMap(([panel, from]) => {
      const delta = from - panel.getBoundingClientRect().top;
      return Math.abs(delta) > 1
        ? [panel.animate([{ translate: `0 ${delta}px` }, { translate: '0 0' }], { duration: 170, easing: 'ease-out' })]
        : [];
    });
  }

  function commit(next: readonly string[]) {
    place(next);
    order = next;
    const nodes = next.flatMap(id => [
      panels.get(id)!, ...(id === 'metrics' ? [globe] : id === 'activity' ? [dock] : []),
    ]);
    arrangeItems(layout, nodes);
    reset.hidden = order.every((id, index) => defaults[index] === id);
  }

  if (saved !== defaults) commit(saved);

  function orderWith(id: string, to: number) {
    return moveItem(order, order.indexOf(id), to);
  }

  function move(id: string, next: readonly string[]) {
    if (next === order) return;
    commit(next);
    putStored(localStorage, storageKey, next);
    status.textContent = `${labels[id]} moved to position ${order.indexOf(id) + 1} of ${order.length}.`;
  }

  function sourcePanel(target: Element) {
    const panel = target.closest<HTMLElement>('[data-layout-row]');
    if (!panel || !layout.contains(panel)) return null;
    const control = target.closest('button, a, input, select, textarea, label, td, th, [data-panel-resize]');
    if (control && panel.contains(control)) return null;
    return target === panel || target.closest('[data-panel-handle]') ? panel : null;
  }

  for (const [id, panel] of panels) {
    const handle = requireElement('[data-panel-handle][tabindex]', panel);
    handle.tabIndex = 0;
    handles.set(id, handle);
    handle.addEventListener('keydown', event => {
      if (event.target !== handle || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      const next = orderWith(id, order.indexOf(id) + direction);
      if (next === order) return;
      move(id, next);
      handle.focus({ preventScroll: true });
      handle.scrollIntoView({ block: 'nearest' });
    });
  }

  reset.addEventListener('click', () => {
    commit(defaults);
    putStored(localStorage, storageKey, defaults);
    status.textContent = 'Default panel order restored.';
    handles.get(defaults[0])?.focus({ preventScroll: true });
  });

  return {
    contextFor(target: Element) {
      const panel = sourcePanel(target);
      if (!panel) return null;
      const id = panel.dataset.layoutRow ?? '';
      return { question: 'Tell me', scope: ` about ${panel.dataset.contextTopic}`, label: labels[id], icon: 'stack' };
    },
    startDrag(target: Element) {
      const source = sourcePanel(target);
      if (!source || dragging) return null;
      const panel = source;
      dragging = true;
      layout.dataset.ordering = '';
      for (const animation of animations) animation.cancel();
      const id = panel.dataset.layoutRow ?? '';
      const slots = order.map(key => {
        const box = panels.get(key)!.getBoundingClientRect();
        return { top: box.top + scrollY, bottom: box.bottom + scrollY };
      });
      let point: PointerEvent | undefined;
      let overChat = false;
      let frame: number | undefined;

      function targetIndex(location: PointerEvent) {
        const { clientX: x, clientY: y } = location;
        const { left, right } = layout.getBoundingClientRect();
        const pageY = y + scrollY;
        if (x < left || x > right || pageY < slots[0].top - 8 || pageY > slots[slots.length - 1].bottom + 8) return -1;
        return slots.findIndex((slot, index) => !slots[index + 1] || pageY <= (slot.bottom + slots[index + 1].top) / 2);
      }

      function update() {
        if (!point) return;
        const next = overChat ? order : orderWith(id, targetIndex(point));
        place(next, true);
        panel.toggleAttribute('data-panel-preview', next !== order);
      }

      function scrollNearEdge() {
        frame = undefined;
        if (!point) return;
        const { clientX: x, clientY: y } = point;
        const { left, right } = layout.getBoundingClientRect();
        if (overChat || x < left || x > right) return;
        const speed = y < 54 ? y - 54 : Math.max(0, y - innerHeight + 54);
        if (!speed) return;
        const previous = scrollY;
        scrollBy(0, Math.max(-16, Math.min(16, speed / 4)));
        update();
        if (scrollY !== previous) frame = requestAnimationFrame(scrollNearEdge);
      }

      return {
        preview(location: PointerEvent, isChat: boolean) {
          point = location;
          overChat = isChat;
          update();
          if (frame === undefined) frame = requestAnimationFrame(scrollNearEdge);
        },
        finish(location: PointerEvent | null, dropped: boolean) {
          if (frame !== undefined) cancelAnimationFrame(frame);
          const next = dropped && location ? orderWith(id, targetIndex(location)) : order;
          if (next === order) place(order, true);
          else move(id, next);
          panel.removeAttribute('data-panel-preview');
          delete layout.dataset.ordering;
          dragging = false;
        },
      };
    },
  };
}
