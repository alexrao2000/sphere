import { chartQuestion } from './chart-data.js';
import { continents } from './geography.js';
import { marketByName } from './markets.js';
import { matchesTransaction } from './filters.js';
import { bindContextSource } from './context-drag.js';
import { createGlobe } from './globe.js';
import { byId, compactMoney, icon, money, safe } from './ui.js';
import { salesMetrics } from './money.js';

const metricFields = [
  ['revenue', 'Total revenue', 'revenueCents', 'revenue'],
  ['count', 'Transactions', 'count', 'stack'],
  ['average', 'Average deal', 'averageCents', 'trend'],
  ['largest', 'Largest deal', 'largestCents', 'trend'],
  ['reps', 'Active reps', 'activeReps', 'people'],
  ['repeat', 'Repeat customers', 'repeatCustomers', 'repeat'],
];

const views = ['', ...continents];

export function createRegionNavigator({ onChange, onAsk }) {
  const rail = byId('metrics');
  const tabs = byId('region-tabs');
  const previous = byId('previous-metrics');
  const next = byId('next-metrics');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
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
    const index = indexFor(continent);
    geography = { continent, country, region };
    globe.select(country, region);
    const animate = source !== 'restore' && source !== 'globe' && source !== 'external' && !motion.matches;
    if (source !== 'globe') globe.orient(continent, country, source !== 'restore');
    previous.disabled = index === 0;
    next.disabled = index === views.length - 1;
    for (const [i, button] of [...tabs.children].entries()) {
      button.setAttribute('aria-pressed', String(i === index));
      rail.children[i].inert = i !== index;
    }
    const behavior = animate ? 'smooth' : 'instant';
    if (source !== 'scroll') {
      animationTarget = animate ? index : null;
      rail.scrollTo({ left: rail.clientWidth * index, behavior });
    }
    renderMetrics();
    if (source !== 'restore' && source !== 'external') onChange(geography);
    return geography;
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
  tabs.addEventListener('click', event => {
    const button = event.target.closest('[data-continent-index]');
    if (!button) return;
    const continent = views[Number(button.dataset.continentIndex)];
    select({ continent: continent === geography.continent && !geography.country && !geography.region ? '' : continent });
  });
  bindContextSource(tabs, target => {
    const button = target.closest('[data-continent-index]');
    if (!button) return null;
    const continent = views[Number(button.dataset.continentIndex)];
    return { ...chartQuestion('revenue', { continent }), label: continent || 'All regions', icon: 'globe' };
  }, onAsk, { touch: true });

  const metricButton = event => event.target.closest('[data-report]');
  function metricContext(button) {
    const { continent, country, region } = geography;
    return chartQuestion(button.dataset.report, { continent: country ? '' : continent, country, region });
  }
  bindContextSource(rail, target => {
    const button = target.closest('[data-report]');
    return button && metricContext(button);
  }, onAsk);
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
      slide.querySelector('.region-scope').textContent = [label, 'All time · USD equivalent'].filter(Boolean).join(' · ');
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
        tabs.innerHTML = views.map((continent, i) => {
          const label = safe(continent || 'All regions');
          return `<button type="button" class="ds-focus" data-continent-index="${i}" aria-label="${label}" data-tooltip="${label}">
            <span class="region-icon">${icon(continent || 'globe')}</span>
          </button>`;
        }).join('');
        rail.innerHTML = views.map(continent => `<div class="region-slide card" aria-label="${safe(continent || 'All regions')}">
          ${metricFields.map(([report, label, key, symbol]) => `<button type="button" class="metric ds-focus" data-report="${report}"
              aria-label="Ask chat about ${label.toLowerCase()}" title="Ask chat about ${label.toLowerCase()}">
            <span class="metric-label"><span class="metric-icon">${icon(symbol)}</span>${label}</span>
            <strong class="metric-value" data-metric="${key}"></strong>
          </button>`).join('')}
          <small class="region-scope">All time · USD equivalent</small>
        </div>`).join('');
        select(initial, 'restore');
      } else renderMetrics();
      return geography;
    },
  };
}
