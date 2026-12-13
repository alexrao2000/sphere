import { chartQuestion } from '../shared/chart-data.ts';
import { continents } from '../shared/geography.js';
import { marketByName } from '../shared/markets.js';
import { matchesTransaction } from '../shared/filters.ts';
import { bindContextSource } from './context-drag.js';
import { createGlobe } from './globe.js';
import { arrangeItems, loadItemOrder, moveItem, previewItemOrder } from './item-order.js';
import { byId, compactMoney, icon, money, putStored, safe } from './ui.js';
import { salesMetrics } from '../shared/money.ts';

const metricFields = [
  ['revenue', 'Total revenue', 'revenueCents', 'revenue'],
  ['count', 'Transactions', 'count', 'stack'],
  ['average', 'Average deal', 'averageCents', 'trend'],
  ['largest', 'Largest deal', 'largestCents', 'trend'],
  ['reps', 'Active reps', 'activeReps', 'people'],
  ['repeat', 'Repeat customers', 'repeatCustomers', 'repeat'],
];

const defaultViews = ['', ...continents];
const metricById = new Map(metricFields.map(field => [field[0], field]));
const viewOrderKey = 'salesroom.regionOrder';
const metricOrderKey = 'salesroom.metricOrder';
const directions = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 };

export function createRegionNavigator({ onChange, onAsk }) {
  const rail = byId('metrics');
  const tabs = byId('region-tabs');
  const previous = byId('previous-metrics');
  const next = byId('next-metrics');
  const status = byId('item-order-status');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let views = loadItemOrder(viewOrderKey, defaultViews);
  let metricOrder = loadItemOrder(metricOrderKey, [...metricById.keys()]);
  let geography = { continent: '', country: '', region: '' };
  let snapshot;
  let settle;
  let animationTarget = null;

  const globe = createGlobe({
    onContinent(continent) {
      if (!geography.country && continent !== geography.continent) select({ continent }, 'globe');
    },
    onCountry(country) {
      if (country === geography.country) select({ continent: geography.continent }, 'globe');
      else select({ country });
    },
    onTerritory(region) {
      select({ ...geography, region: geography.region === region ? '' : region }, 'globe');
    },
    onAsk,
  });

  function indexFor(continent = geography.continent) {
    return views.indexOf(continent);
  }

  function select(filters = {}, source = 'control') {
    if (!snapshot) return;
    const { country = '', region = '' } = filters;
    const continent = views.includes(filters.continent) && filters.continent
      ? filters.continent : marketByName.get(country)?.continent || '';
    if (source !== 'restore' && continent === geography.continent && country === geography.country && region === geography.region) return geography;
    geography = { continent, country, region };
    globe.select(country, region);
    const animate = source !== 'restore' && source !== 'globe' && source !== 'external' && !motion.matches;
    if (source !== 'globe') globe.orient(continent, country, source !== 'restore');
    syncSelection({ alignRail: source !== 'scroll', animate });
    renderMetrics();
    if (source !== 'restore' && source !== 'external') onChange(geography);
    return geography;
  }

  function syncSelection({ alignRail = true, animate = false } = {}) {
    const index = indexFor();
    previous.disabled = index === 0;
    next.disabled = index === views.length - 1;
    for (const [i, button] of [...tabs.children].entries()) {
      button.setAttribute('aria-pressed', String(i === index));
      rail.children[i].inert = i !== index;
    }
    const behavior = animate ? 'smooth' : 'instant';
    if (alignRail) {
      animationTarget = animate ? index : null;
      rail.scrollTo({ left: rail.clientWidth * index, behavior });
    }
  }

  function step(direction) {
    const position = indexFor() + direction;
    if (position >= 0 && position < views.length) select({ continent: views[position] });
  }

  function settleScroll() {
    if (!rail.clientWidth || !snapshot) return;
    const active = Math.round(rail.scrollLeft / rail.clientWidth);
    if (animationTarget !== null && active !== animationTarget) return;
    animationTarget = null;
    if (indexFor() !== active) select({ continent: views[active] }, 'scroll');
  }

  for (const event of ['pointerdown', 'wheel']) {
    rail.addEventListener(event, () => { animationTarget = null; }, { passive: true });
  }
  rail.addEventListener('scroll', () => {
    clearTimeout(settle);
    settle = setTimeout(settleScroll, 100);
  }, { passive: true });
  new ResizeObserver(() => {
    if (rail.clientWidth && snapshot) {
      rail.scrollTo({ left: rail.clientWidth * indexFor(), behavior: 'instant' });
    }
  }).observe(rail);
  rail.addEventListener('keydown', event => {
    if (event.target !== rail || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    step(event.key === 'ArrowRight' ? 1 : -1);
  });
  previous.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));

  function reorderViews(items) {
    const slides = new Map(views.map((continent, index) => [continent, rail.children[index]]));
    views = items.map(item => item.dataset.continent);
    clearTimeout(settle);
    arrangeItems(tabs, items);
    arrangeItems(rail, views.map(continent => slides.get(continent)));
    syncSelection();
    putStored(localStorage, viewOrderKey, views);
  }

  function metricItems(slide) {
    return [...slide.querySelectorAll('.metric')];
  }

  function reorderMetrics(items) {
    metricOrder = items.map(item => item.dataset.report);
    for (const slide of rail.children) {
      const byReport = new Map(metricItems(slide).map(item => [item.dataset.report, item]));
      arrangeItems(slide, metricOrder.map(report => byReport.get(report)));
    }
    putStored(localStorage, metricOrderKey, metricOrder);
  }

  function reorderWithKeyboard(event, item, items, reorder, arrows) {
    const direction = arrows[event.key];
    if (!event.altKey || !direction) return;
    event.preventDefault();
    const from = items.indexOf(item);
    const ordered = moveItem(items, from, from + direction);
    if (ordered !== items) reorderAndAnnounce(item, ordered, reorder);
    item.focus({ preventScroll: true });
  }

  function reorderAndAnnounce(item, ordered, reorder) {
    reorder(ordered);
    status.textContent = `${item.getAttribute('aria-label').replace(/^Ask chat about /, '')} moved to position ${ordered.indexOf(item) + 1} of ${ordered.length}.`;
  }

  tabs.addEventListener('click', event => {
    const button = event.target.closest('[data-continent]');
    if (!button) return;
    const { continent } = button.dataset;
    select({ continent: continent === geography.continent && !geography.country && !geography.region ? '' : continent });
  });
  tabs.addEventListener('keydown', event => {
    const button = event.target.closest('[data-continent]');
    if (button) reorderWithKeyboard(event, button, [...tabs.children], reorderViews, directions);
  });
  bindContextSource(tabs, target => {
    const button = target.closest('[data-continent]');
    if (!button) return null;
    const { continent } = button.dataset;
    return { ...chartQuestion('revenue', { continent }), label: continent || 'All regions', icon: 'globe' };
  }, onAsk, {
    touch: true,
    alternateDrop(target) {
      const button = target.closest('[data-continent]');
      return previewItemOrder(button, [...tabs.children], ordered => reorderAndAnnounce(button, ordered, reorderViews));
    },
  });

  const metricButton = event => event.target.closest('[data-report]');
  function metricContext(button) {
    const { continent, country, region } = geography;
    return chartQuestion(button.dataset.report, { continent: country ? '' : continent, country, region });
  }
  bindContextSource(rail, target => {
    const button = target.closest('[data-report]');
    return button && metricContext(button);
  }, onAsk, {
    touch: target => Boolean(target.closest('.metric-label')),
    alternateDrop(target) {
      const button = target.closest('[data-report]');
      return previewItemOrder(button, metricItems(button.parentElement), ordered => reorderAndAnnounce(button, ordered, reorderMetrics));
    },
  });
  rail.addEventListener('keydown', event => {
    const button = metricButton(event);
    if (!button) return;
    reorderWithKeyboard(event, button, metricItems(button.parentElement), reorderMetrics, {
      ...directions, ArrowUp: -3, ArrowDown: 3,
    });
  });
  rail.addEventListener('click', event => {
    const button = metricButton(event);
    if (button) onAsk(metricContext(button));
  });

  function renderMetrics() {
    const { analytics, transactions } = snapshot;
    for (const [i, slide] of [...rail.children].entries()) {
      const scope = i === indexFor() ? geography : { continent: views[i] };
      const filtered = Object.values(scope).some(Boolean);
      const summary = filtered ? salesMetrics(transactions.filter(row => matchesTransaction(row, scope))) : analytics;
      const label = [scope.country, scope.region].filter(Boolean).join(' · ');
      slide.querySelector('.region-scope-place').textContent = label || 'All regions';
      for (const value of slide.querySelectorAll('[data-metric]')) {
        const key = value.dataset.metric;
        const monetary = key.endsWith('Cents');
        const exact = monetary ? money(summary[key]) : Number(summary[key]).toLocaleString('en-US');
        value.textContent = monetary && exact.length > 11 ? compactMoney(summary[key]) : exact;
        value.title = exact;
      }
    }
  }

  return {
    select,
    update(nextSnapshot, initial) {
      const first = !snapshot;
      snapshot = nextSnapshot;
      globe.updateMarkets(snapshot.transactions);
      if (first) {
        tabs.innerHTML = views.map(continent => {
          const label = safe(continent || 'All regions');
          return `<button type="button" class="ds-focus" data-continent="${safe(continent)}" aria-describedby="item-order-help" aria-label="${label}" data-tooltip="${label}">
            <span class="region-icon">${icon(continent || 'globe')}</span>
          </button>`;
        }).join('');
        rail.innerHTML = views.map(continent => `<div class="region-slide card" aria-label="${safe(continent || 'All regions')}">
          ${metricOrder.map(id => metricById.get(id)).map(([report, label, key, symbol]) => `<button type="button" class="metric ds-focus" data-report="${report}"
              aria-describedby="item-order-help" aria-label="Ask chat about ${label.toLowerCase()}" title="Ask chat about ${label.toLowerCase()}">
            <span class="metric-label"><span class="metric-icon">${icon(symbol)}</span>${label}</span>
            <strong class="metric-value" data-metric="${key}"></strong>
          </button>`).join('')}
          <small class="region-scope" data-panel-handle>
            <span class="region-scope-place"></span>
            <span class="region-scope-details">
              <span class="region-scope-icon ds-focus" role="img" tabindex="0" aria-label="All time" data-tooltip="All time">${icon('history')}</span>
              <span class="region-scope-icon ds-focus" role="img" tabindex="0" aria-label="USD equivalent" data-tooltip="USD equivalent"><span aria-hidden="true">$</span></span>
            </span>
          </small>
        </div>`).join('');
        select(initial, 'restore');
      } else renderMetrics();
      return geography;
    },
  };
}
