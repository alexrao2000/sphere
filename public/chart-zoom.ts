import { dayMs, isoDay } from '../shared/dates.ts';

const clamp = (fraction: number) => Math.min(1, Math.max(0, fraction));

type DateRange = { from: string; until: string };

export function bindChartZoom(plot: HTMLElement, getBuckets: () => readonly Partial<DateRange>[], applyZoom: (range: DateRange) => void) {
  plot.addEventListener('pointerdown', event => {
    if (!(event.target instanceof Element)) return;
    const area = event.target.closest<HTMLElement>('[data-zoom-area]');
    if (!area || event.button !== 0 || !event.isPrimary || (event.target.closest('[data-point]') && !event.shiftKey)) return;
    event.stopImmediatePropagation();
    const session = new AbortController();
    const { signal } = session;
    const fraction = (point: Pick<PointerEvent, 'clientX'>) => {
      const { left, width } = area.getBoundingClientRect();
      return clamp((point.clientX - left) / width);
    };
    const start = fraction(event);
    const buckets = getBuckets();
    let brush: HTMLDivElement | undefined;

    window.addEventListener('pointermove', move => {
      if (event.pointerId !== move.pointerId || !area.isConnected) return;
      if (!brush && Math.abs(move.clientX - event.clientX) < 8) return;
      if (!brush) {
        brush = document.createElement('div');
        brush.className = 'chart-brush';
        brush.setAttribute('aria-hidden', 'true');
        area.append(brush);
      }
      const end = fraction(move);
      brush.style.insetInlineStart = `${Math.min(start, end) * 100}%`;
      brush.style.width = `${Math.abs(start - end) * 100}%`;
    }, { signal });

    function finish(end: PointerEvent | null, commit: boolean) {
      session.abort();
      if (!brush) return;
      brush.remove();
      if (!commit || !end || !area?.isConnected) return;
      const position = fraction(end);
      const left = Math.min(start, position);
      const right = Math.max(start, position);
      if (area.dataset.epoch) {
        const epoch = Number(area.dataset.epoch);
        const days = Number(area.dataset.days);
        applyZoom({ from: isoDay(epoch + Math.round(days * left) * dayMs), until: isoDay(epoch + (Math.round(days * right) + 1) * dayMs) });
      } else if (buckets.length) {
        const binAt = (ratio: number) => buckets[Math.min(buckets.length - 1, Math.floor(ratio * buckets.length))];
        const { from } = binAt(left);
        const { until } = binAt(right);
        if (from && until) applyZoom({ from, until });
      }
    }
    for (const type of ['pointerup', 'pointercancel'] as const) {
      window.addEventListener(type, end => {
        if (event.pointerId === end.pointerId) finish(end, type === 'pointerup');
      }, { signal });
    }
    window.addEventListener('blur', () => finish(null, false), { signal });
    window.addEventListener('keydown', key => {
      if (key.key !== 'Escape' || !brush) return;
      key.preventDefault();
      key.stopPropagation();
      finish(null, false);
    }, { signal, capture: true });
  });
}
