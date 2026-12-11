import { chartQuestion } from './chart-data.js';
import { bindContextSource } from './context-drag.js';
import { createGlobe } from './globe.js';
import { byId, compactMoney, icon, money, safe } from './ui.js';

const metricFields = [
  ['revenue', 'Total revenue', 'revenueCents', 'revenue'],
  ['count', 'Transactions', 'count', 'stack'],
  ['average', 'Average deal', 'averageCents', 'trend'],
  ['largest', 'Largest deal', 'largestCents', 'trend'],
  ['reps', 'Active reps', 'activeReps', 'people'],
  ['repeat', 'Repeat customers', 'repeatCustomers', 'repeat'],
];

export function createRegionNavigator({ onChange, onAsk }) {
  const rail = byId('metrics');
  const tabs = byId('region-tabs');
  const previous = byId('previous-metrics');
  const next = byId('next-metrics');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let regions = [];
  let index = 0;
  let settle;
  let animationTarget = null;
  const pointGlobe = createGlobe(step);

  function setIndex(nextIndex, source = 'control', animate = true) {
    index = Math.max(0, Math.min(regions.length - 1, nextIndex));
    const region = regions[index] ?? '';
    pointGlobe(region);
    previous.disabled = index === 0;
    next.disabled = index === regions.length - 1;
    for (const [i, button] of [...tabs.children].entries()) {
      button.setAttribute('aria-pressed', String(i === index));
      rail.children[i].inert = i !== index;
    }
    if (source !== 'scroll') {
      const behavior = animate && !motion.matches ? 'smooth' : 'instant';
      animationTarget = behavior === 'smooth' ? index : null;
      rail.scrollTo({ left: rail.clientWidth * index, behavior });
    }
    if (source !== 'chart') onChange(region);
  }

  function step(direction) {
    if (index + direction < 0 || index + direction >= regions.length) return false;
    setIndex(index + direction);
    return true;
  }

  function settleScroll() {
    if (!rail.clientWidth || !regions.length) return;
    const active = Math.round(rail.scrollLeft / rail.clientWidth);
    if (animationTarget !== null && active !== animationTarget) return;
    animationTarget = null;
    if (index !== active) setIndex(active, 'scroll');
  }

  for (const event of ['pointerdown', 'wheel']) {
    rail.addEventListener(event, () => { animationTarget = null; }, { passive: true });
  }
  rail.addEventListener('scroll', () => {
    clearTimeout(settle);
    settle = setTimeout(settleScroll, 100);
  }, { passive: true });
  new ResizeObserver(() => {
    if (rail.clientWidth) rail.scrollTo({ left: rail.clientWidth * index, behavior: 'instant' });
  }).observe(rail);
  rail.addEventListener('keydown', event => {
    if (event.target !== rail || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    step(event.key === 'ArrowRight' ? 1 : -1);
  });
  previous.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  tabs.addEventListener('click', event => {
    const button = event.target.closest('[data-region-index]');
    if (button) setIndex(Number(button.dataset.regionIndex));
  });

  const metricButton = event => event.target.closest('[data-report]');
  function metricContext(button) {
    const region = regions[Number(button.closest('[data-slide]').dataset.slide)];
    return chartQuestion(button.dataset.report, { region });
  }
  bindContextSource(rail, target => {
    const button = target.closest('[data-report]');
    return button && metricContext(button);
  }, onAsk);
  rail.addEventListener('click', event => {
    const button = metricButton(event);
    if (button) onAsk(metricContext(button));
  });

  return {
    sync(region) {
      const position = regions.indexOf(region);
      if (position >= 0 && position !== index) setIndex(position, 'chart');
    },
    update(analytics, initialRegion) {
      if (!regions.length) {
        const order = ['West', 'Central', 'East', 'International'];
        regions = ['', ...order.filter(region => Object.hasOwn(analytics.regions, region))];
        tabs.innerHTML = regions.map((region, i) => `<button type="button" class="ds-focus" data-region-index="${i}">${safe(region || 'All regions')}</button>`).join('');
        rail.innerHTML = regions.map((region, i) => `<div class="region-slide card" data-slide="${i}" aria-label="${safe(region || 'All regions')}">
          ${metricFields.map(([report, label, key, symbol]) => `<button type="button" class="metric ds-focus" data-report="${report}"
              aria-label="Ask chat about ${label.toLowerCase()}" title="Ask chat about ${label.toLowerCase()}">
            <span class="metric-label"><span class="metric-icon">${icon(symbol)}</span>${label}</span>
            <strong class="metric-value" data-metric="${key}"></strong>
          </button>`).join('')}
          <small class="region-scope">All time · USD equivalent</small>
        </div>`).join('');
        setIndex(regions.indexOf(initialRegion), 'chart', false);
      }
      for (const [i, slide] of [...rail.children].entries()) {
        const summary = i ? analytics.territories[regions[i]] : analytics;
        for (const value of slide.querySelectorAll('[data-metric]')) {
          const key = value.dataset.metric;
          const monetary = key.endsWith('Cents');
          const exact = monetary ? money(summary[key]) : Number(summary[key]).toLocaleString('en-US');
          value.textContent = monetary && exact.length > 11 ? compactMoney(summary[key]) : exact;
          value.title = exact;
        }
      }
    },
  };
}
