import { byId, getStored, putStored, requireElement } from './ui.ts';

const stops = [
  {
    title: 'Browse continents',
    text: 'Drag Earth or swipe the metrics to browse continents. Choose a country pin to filter the dashboard. The U.S. pin also reveals its sales territories.',
    target: 'globe',
    fallback: 'region-tabs',
  },
  {
    title: 'Explore sales activity',
    text: 'Switch between bars, a line, and a table. Choose the metric, grouping, dates, and region independently.',
    target: 'chart-views',
  },
  {
    title: 'Ask about a number',
    text: 'Select a point and choose Ask chat, or drag it into chat. The component appears above the composer, where you can type your question or send it as is.',
    target: 'revenue-plot',
  },
  {
    title: 'Teach the assistant',
    text: 'Ask for John’s deals and choose a rep. If you meant the other John, say so. The assistant remembers the correction.',
    target: 'open-assistant',
    fallback: 'assistant-heading',
  },
  {
    title: 'Watch new deals come in',
    text: 'Create a deal or start Simulate sales. The dashboard updates and meaningful regional shifts appear in chat.',
    target: 'simulation-toggle',
  },
  {
    title: 'Choose how you work',
    text: 'Drag the chat by its header, resize from the corner, or dock it beside the chart. Background effects controls the globe and artwork.',
    target: 'toggle-atmosphere',
  },
];

export function createTour({ showOverview }: { showOverview: () => void }) {
  const panel = requireElement('#tour');
  const launcher = requireElement('#open-tour');
  const next = requireElement<HTMLButtonElement>('#tour-next');
  const previous = requireElement<HTMLButtonElement>('#tour-back');
  const dismiss = requireElement('#tour-dismiss');
  const key = 'salesroom.tourSeen';
  let index = 0;
  let marked: HTMLElement | null = null;
  let frame = 0;
  const visible = (element: HTMLElement | null): element is HTMLElement => Boolean(element?.getClientRects().length && getComputedStyle(element).visibility === 'visible');

  function targetForStep() {
    const { target, fallback } = stops[index];
    const element = byId(target);
    if (target === 'revenue-plot') return element?.querySelector<HTMLElement>('[data-point]') || requireElement('#chart-views');
    if (visible(element)) return element;
    const alternate = fallback ? byId(fallback) : null;
    return visible(alternate) ? alternate : launcher;
  }

  function position() {
    if (panel.hidden) return;
    const nextTarget = targetForStep();
    if (marked !== nextTarget) {
      marked?.classList.remove('tour-target');
      marked = nextTarget;
      marked.classList.add('tour-target');
    }
    const anchor = marked.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const gutter = 12;
    const middle = anchor.left + anchor.width / 2;
    const left = Math.max(gutter, Math.min(middle - width / 2, document.documentElement.clientWidth - width - gutter));
    const below = anchor.bottom + height + 2 * gutter <= innerHeight || anchor.top < height + 2 * gutter;
    const edge = below ? anchor.bottom + gutter : anchor.top - height - gutter;
    panel.dataset.placement = below ? 'below' : 'above';
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(gutter, Math.min(edge, innerHeight - height - gutter))}px`;
    panel.style.setProperty('--tour-pointer', `${Math.max(16, Math.min(width - 16, middle - left))}px`);
  }

  function followTarget() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(position);
  }

  function show(advance = false, focusTarget = false) {
    const stop = stops[index];
    panel.hidden = false;
    launcher.setAttribute('aria-expanded', 'true');
    requireElement('#tour-heading').textContent = stop.title;
    requireElement('#tour-text').textContent = stop.text;
    requireElement('#tour-step').textContent = `Quick tour · ${index + 1} of ${stops.length}`;
    previous.disabled = index === 0;
    next.textContent = index === stops.length - 1 ? 'Done' : 'Next';
    position();
    if (advance && marked?.getClientRects().length) {
      marked.scrollIntoView({ block: 'nearest' });
      if (focusTarget) (marked.querySelector('button') || marked).focus({ preventScroll: true });
    }
    followTarget();
  }

  function finish() {
    panel.hidden = true;
    launcher.setAttribute('aria-expanded', 'false');
    marked?.classList.remove('tour-target');
    marked = null;
    putStored(localStorage, key, true);
    launcher.focus({ preventScroll: true });
  }

  launcher.addEventListener('click', () => {
    if (!panel.hidden) return finish();
    showOverview();
    index = 0;
    show();
    requireElement('#tour-heading').focus({ preventScroll: true });
  });
  next.addEventListener('click', event => {
    if (index === stops.length - 1) finish();
    else { index += 1; show(true, event.detail > 0); }
  });
  previous.addEventListener('click', event => { index -= 1; show(true, event.detail > 0); });
  dismiss.addEventListener('click', finish);
  window.addEventListener('scroll', followTarget, { passive: true });
  window.addEventListener('resize', followTarget, { passive: true });
  new ResizeObserver(followTarget).observe(panel);
  const targetUpdates = new MutationObserver(followTarget);
  targetUpdates.observe(requireElement('#revenue-plot'), { childList: true });
  targetUpdates.observe(requireElement('#earth'), { attributes: true, attributeFilter: ['data-starting'] });
  document.addEventListener('salesroom:route', followTarget);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !panel.hidden &&
      (panel.contains(document.activeElement) || marked?.contains(document.activeElement))) finish();
  });

  function showFirstRun() {
    if (panel.hidden && !getStored(localStorage, key, false)) show();
  }

  if (requireElement('#dashboard-content').getAttribute('aria-busy') === 'false') showFirstRun();
  else document.addEventListener('salesroom:overview-ready', showFirstRun, { once: true });
}
