import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Icon } from './icon.tsx';
import { chartQuestion } from '../shared/chart-data.ts';
import { continents } from '../shared/geography.ts';
import { marketByName } from '../shared/markets.ts';
import { matchesTransaction } from '../shared/filters.ts';
import { bindContextSource, type ContextDrop } from './context-drag.ts';
import { createGlobe } from './globe.ts';
import { loadItemOrder, moveItem, previewItemOrder } from './item-order.ts';
import { compactMoney, money, putStored, requireElement } from './ui.ts';
import { salesMetrics, type Transaction } from '../shared/money.ts';

const metricFields = [
  ['revenue', 'Total revenue', 'revenueCents', 'revenue'],
  ['count', 'Transactions', 'count', 'stack'],
  ['average', 'Average deal', 'averageCents', 'trend'],
  ['largest', 'Largest deal', 'largestCents', 'trend'],
  ['reps', 'Active reps', 'activeReps', 'people'],
  ['repeat', 'Repeat customers', 'repeatCustomers', 'repeat'],
] as const;

type MetricField = (typeof metricFields)[number];
type Report = MetricField[0];
type Geography = { continent: string; country: string; region: string };
export type RegionSnapshot = { analytics: ReturnType<typeof salesMetrics>; transactions: Transaction[] };
type Reorder = (items: readonly HTMLButtonElement[]) => void;

const defaultViews: readonly string[] = ['', ...continents];
const metricById = new Map(metricFields.map(field => [field[0], field]));
const viewOrderKey = 'salesroom.regionOrder';
const metricOrderKey = 'salesroom.metricOrder';
const directions = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 };

function RegionSlide({ continent, scope, active, order, snapshot }: {
  continent: string; scope: Partial<Geography>; active: boolean;
  order: readonly Report[]; snapshot: RegionSnapshot;
}) {
  const { analytics, transactions } = snapshot;
  const summary = Object.values(scope).some(Boolean)
    ? salesMetrics(transactions.filter(row => matchesTransaction(row, scope)))
    : analytics;
  const place = [scope.country, scope.region].filter(Boolean).join(' · ');

  return <div className="region-slide card" aria-label={continent || 'All regions'} inert={!active}>
    {order.map(report => {
      const field = metricById.get(report);
      if (!field) return null;
      const [, label, key, symbol] = field;
      const monetary = key.endsWith('Cents');
      const exact = monetary ? money(summary[key]) : Number(summary[key]).toLocaleString('en-US');
      const value = monetary && exact.length > 11 ? compactMoney(summary[key]) : exact;
      const questionLabel = `Ask chat about ${label.toLowerCase()}`;
      return <button key={report} type="button" className="metric ds-focus" data-report={report}
        aria-describedby="item-order-help" aria-label={questionLabel} title={questionLabel}>
        <span className="metric-label"><Icon name={symbol} className="metric-icon" />{label}</span>
        <strong className="metric-value" data-metric={key} title={exact}>{value}</strong>
      </button>;
    })}
    <small className="region-scope" data-panel-handle="">
      <span className="region-scope-place">{place || 'All regions'}</span>
      <span className="region-scope-details">
        <span className="region-scope-icon ds-focus" role="img" tabIndex={0} aria-label="All time" data-tooltip="All time">
          <Icon name="history" />
        </span>
        <span className="region-scope-icon ds-focus" role="img" tabIndex={0} aria-label="USD equivalent" data-tooltip="USD equivalent">
          <span aria-hidden="true">$</span>
        </span>
      </span>
    </small>
  </div>;
}

export function createRegionNavigator({ onChange, onAsk }: {
  onChange: (scope: Geography) => void;
  onAsk: (context: ContextDrop) => unknown;
}) {
  const rail = requireElement('#metrics');
  const tabs = requireElement('#region-tabs');
  const previous = requireElement<HTMLButtonElement>('#previous-metrics');
  const next = requireElement<HTMLButtonElement>('#next-metrics');
  const status = requireElement('#item-order-status');
  const tabRoot = createRoot(tabs);
  const railRoot = createRoot(rail);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let views = loadItemOrder(viewOrderKey, defaultViews);
  let metricOrder = loadItemOrder(metricOrderKey, [...metricById.keys()]);
  let geography = { continent: '', country: '', region: '' };
  let snapshot: RegionSnapshot | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let animationTarget: number | null = null;

  const globe = createGlobe({
    onContinent(continent: string) {
      if (!geography.country && continent !== geography.continent) select({ continent }, 'globe');
    },
    onCountry(country: string) {
      if (country === geography.country) select({ continent: geography.continent }, 'globe');
      else select({ country });
    },
    onTerritory(region: string) {
      select({ ...geography, region: geography.region === region ? '' : region }, 'globe');
    },
    onAsk,
  });

  function indexFor(continent = geography.continent) {
    return views.indexOf(continent);
  }

  function select(filters: Partial<Geography> = {}, source = 'control') {
    if (!snapshot) return;
    const { country = '', region = '' } = filters;
    const continent = filters.continent && views.includes(filters.continent)
      ? filters.continent : marketByName.get(country)?.continent || '';
    if (source !== 'restore' && continent === geography.continent && country === geography.country && region === geography.region) return geography;
    geography = { continent, country, region };
    globe.select(country, region);
    const animate = source !== 'restore' && source !== 'globe' && source !== 'external' && !motion.matches;
    if (source !== 'globe') globe.orient(continent, country, source !== 'restore');
    renderSelection();
    syncSelection({ alignRail: source !== 'scroll', animate });
    if (source !== 'restore' && source !== 'external') onChange(geography);
    return geography;
  }

  function syncSelection({ alignRail = true, animate = false } = {}) {
    const index = indexFor();
    previous.disabled = index === 0;
    next.disabled = index === views.length - 1;
    const behavior = animate ? 'smooth' : 'instant';
    if (alignRail) {
      animationTarget = animate ? index : null;
      rail.scrollTo({ left: rail.clientWidth * index, behavior });
    }
  }

  function step(direction: number) {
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

  const tabItems = () => Array.from(tabs.querySelectorAll<HTMLButtonElement>('button[data-continent]'));
  const metricItems = (slide: HTMLElement | null) => Array.from(slide?.querySelectorAll<HTMLButtonElement>('button[data-report]') ?? []);

  const reorderViews: Reorder = items => {
    views = items.map(item => item.dataset.continent ?? '');
    clearTimeout(settle);
    renderSelection();
    syncSelection();
    putStored(localStorage, viewOrderKey, views);
  };

  const reorderMetrics: Reorder = items => {
    metricOrder = items.flatMap(item => {
      const report = item.dataset.report as Report;
      return metricById.has(report) ? [report] : [];
    });
    renderSelection();
    putStored(localStorage, metricOrderKey, metricOrder);
  };

  function reorderWithKeyboard(event: KeyboardEvent, item: HTMLButtonElement, items: readonly HTMLButtonElement[], reorder: Reorder, arrows: Record<string, number>) {
    const direction = arrows[event.key];
    if (!event.altKey || !direction) return;
    event.preventDefault();
    const from = items.indexOf(item);
    const ordered = moveItem(items, from, from + direction);
    if (ordered !== items) reorderAndAnnounce(item, ordered, reorder);
    item.focus({ preventScroll: true });
  }

  function reorderAndAnnounce(item: HTMLButtonElement, ordered: readonly HTMLButtonElement[], reorder: Reorder) {
    reorder(ordered);
    status.textContent = `${item.getAttribute('aria-label')?.replace(/^Ask chat about /, '')} moved to position ${ordered.indexOf(item) + 1} of ${ordered.length}.`;
  }

  tabs.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-continent]') : null;
    if (!button) return;
    const { continent = '' } = button.dataset;
    select({ continent: continent === geography.continent && !geography.country && !geography.region ? '' : continent });
  });
  tabs.addEventListener('keydown', event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-continent]') : null;
    if (button) reorderWithKeyboard(event, button, tabItems(), reorderViews, directions);
  });
  bindContextSource(tabs, target => {
    const button = target.closest<HTMLButtonElement>('[data-continent]');
    if (!button) return null;
    const { continent = '' } = button.dataset;
    return { ...chartQuestion('revenue', { continent }), label: continent || 'All regions', icon: 'globe' };
  }, onAsk, {
    touch: true,
    alternateDrop(target) {
      const button = target.closest<HTMLButtonElement>('[data-continent]');
      return button && previewItemOrder(button, tabItems(), ordered => reorderAndAnnounce(button, ordered, reorderViews));
    },
  });

  const metricButton = (event: Event) => event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-report]') : null;
  function metricContext(button: HTMLButtonElement) {
    const { continent, country, region } = geography;
    return chartQuestion(button.dataset.report as Report, { continent: country ? '' : continent, country, region });
  }
  bindContextSource(rail, target => {
    const button = target.closest<HTMLButtonElement>('[data-report]');
    return button && metricContext(button);
  }, onAsk, {
    touch: target => Boolean(target.closest('.metric-label')),
    alternateDrop(target) {
      const button = target.closest<HTMLButtonElement>('[data-report]');
      return button && previewItemOrder(button, metricItems(button.parentElement), ordered => reorderAndAnnounce(button, ordered, reorderMetrics));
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

  function renderSelection() {
    if (!snapshot) return;
    const data = snapshot;
    flushSync(() => {
      tabRoot.render(views.map(continent => {
        const label = continent || 'All regions';
        return <button key={continent} type="button" className="ds-focus" data-continent={continent}
          aria-describedby="item-order-help" aria-label={label} data-tooltip={label} aria-pressed={continent === geography.continent}>
          <Icon name={continent || 'globe'} className="region-icon" />
        </button>;
      }));
      railRoot.render(views.map(continent => {
        const active = continent === geography.continent;
        return <RegionSlide key={continent} continent={continent} scope={active ? geography : { continent }}
          active={active} order={metricOrder} snapshot={data} />;
      }));
    });
  }

  return {
    select,
    update(nextSnapshot: RegionSnapshot, initial?: Partial<Geography>) {
      const first = !snapshot;
      snapshot = nextSnapshot;
      globe.updateMarkets(snapshot.transactions);
      if (first) select(initial, 'restore');
      else renderSelection();
      return geography;
    },
  };
}
