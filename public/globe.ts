import { createEarthRenderer } from './earth-renderer.ts';
import { bindContextSource, type ContextDrop } from './context-drag.ts';
import { countriesWithRevenue, marketByName } from '../shared/markets.ts';

import { requireElement } from './ui.ts';
import type { Transaction } from '../shared/money.ts';
import type { Continent } from '../shared/geography.ts';

type Coordinates = { longitude: number; latitude: number };
type GlobeCallbacks = {
  onContinent(continent: string): void; onCountry(country: string): void; onTerritory(territory: string): void;
  onAsk(context: ContextDrop): unknown;
};
type Motion = { x: number; y: number };
type Gesture = Motion & { id: number; time: number; left: number; top: number; vx: number; vy: number; moved: boolean };

const continentCenters: Record<Continent, [number, number]> = {
  'North America': [-102, 38], 'South America': [-59, -15], Europe: [16, 50],
  Africa: [20, 5], Asia: [103, 38], Oceania: [147, -24], Antarctica: [0, -75],
};
const usa = 'United States';
const usTerritories = ['West', 'Central', 'East'];
const idleDelayMs = 5_000;
const radians = Math.PI / 180;
const clampPitch = (pitch: number) => Math.min(82, Math.max(-82, pitch));

export function normalizeLongitude(longitude: number) {
  return ((longitude + 180) % 360 + 360) % 360 - 180;
}

export function continentAt(longitude: number, latitude: number) {
  const pitch = latitude * radians;
  let closest;
  let nearest = -Infinity;
  for (const [continent, [x, y]] of Object.entries(continentCenters)) {
    const angle = y * radians;
    const score = Math.sin(pitch) * Math.sin(angle) + Math.cos(pitch) * Math.cos(angle) * Math.cos((longitude - x) * radians);
    if (score > nearest) {
      closest = continent;
      nearest = score;
    }
  }
  return closest;
}

export function projectMarket(market: Coordinates, longitude: number, latitude: number) {
  const delta = (market.longitude - longitude) * radians;
  const phi = market.latitude * radians;
  const camera = latitude * radians;
  const east = Math.cos(phi) * Math.sin(delta);
  const north = Math.sin(phi) * Math.cos(camera) - Math.cos(phi) * Math.cos(delta) * Math.sin(camera);
  const depth = Math.sin(phi) * Math.sin(camera) + Math.cos(phi) * Math.cos(delta) * Math.cos(camera);
  return { x: (1 + east) * 50, y: (1 - north) * 50, front: depth > .25 };
}

export function createGlobe({ onContinent, onCountry, onTerritory, onAsk }: GlobeCallbacks) {
  const earth = requireElement('#earth');
  const control = requireElement('#globe');
  const hint = requireElement('.globe-tools:has(#globe)');
  const markerLayer = requireElement('#country-markers');
  const territoryControls = requireElement('#us-territory-controls');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const markers = new Map<string, { market: Coordinates; button: HTMLButtonElement }>();
  let selectedCountry = '';

  function makeMarker(market: { name: string; code?: string }, territory?: string) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = territory ? 'territory-marker ds-focus' : 'country-marker ds-focus';
    const label = territory ? `U.S. ${territory}` : market.name;
    button.title = label;
    button.textContent = territory || market.code || '';
    button.setAttribute('aria-label', `Filter ${label}`);
    button.setAttribute('aria-pressed', 'false');
    button.hidden = !territory;
    (territory ? territoryControls : markerLayer).append(button);
    const scope = territory ? ` in ${territory} and in ${usa}` : ` in ${market.name}`;
    bindContextSource(button, () => ({ question: 'Total revenue', scope, label, icon: 'globe' }), onAsk, { touch: true });
    button.addEventListener('click', () => territory ? onTerritory(territory) : onCountry(market.name));
    return { button };
  }
  const territories = usTerritories.map(name => ({ ...makeMarker({ name: usa }, name), name }));

  let longitude = -108;
  let latitude = 23;
  let renderer: ReturnType<typeof createEarthRenderer> | undefined;
  let frame = 0;
  let previousFrame = 0;
  let lastPaint = 0;
  let visible = false;
  let idleAt = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let gesture: Gesture | null = null;
  let coast: Motion | null = null;
  let destination: Coordinates | null = null;
  const texture = new Image();

  function paint() {
    renderer?.draw(normalizeLongitude(longitude), latitude);
    for (const { market, button } of markers.values()) {
      const point = projectMarket(market, longitude, latitude);
      button.hidden = !point.front;
      if (button.hidden) continue;
      button.style.left = `${point.x}%`;
      button.style.top = `${point.y}%`;
    }
    const usPin = markers.get(usa)?.button;
    const showTerritories = selectedCountry === usa && usPin && !usPin.hidden;
    territoryControls.hidden = !showTerritories;
    hint.toggleAttribute('data-territories', Boolean(showTerritories));
    if (showTerritories) {
      territoryControls.style.left = usPin.style.left;
      territoryControls.style.top = usPin.style.top;
    }
    if (earth.hasAttribute('data-starting')) {
      earth.removeAttribute('data-starting');
      earth.inert = false;
      hint.hidden = false;
      if (!motion.matches) earth.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    }
  }

  function resize() {
    const width = earth.clientWidth;
    visible = width > 0;
    if (!visible || !renderer) return;
    renderer.resize(width);
    paint();
    schedule();
  }

  texture.addEventListener('load', () => {
    renderer = createEarthRenderer(earth, texture);
    resize();
  });
  texture.src = '/blue-marble.jpg';
  new ResizeObserver(resize).observe(earth);

  function schedule() {
    if (!frame && renderer && visible && !document.hidden) frame = requestAnimationFrame(advance);
  }

  function pauseSpin() {
    clearTimeout(idleTimer);
    idleAt = performance.now() + idleDelayMs;
    idleTimer = setTimeout(schedule, idleDelayMs);
  }

  function navigate() {
    const continent = continentAt(longitude, latitude);
    if (continent) onContinent(continent);
  }

  function advance(now: number) {
    frame = 0;
    if (!renderer) return;
    const elapsed = previousFrame ? Math.min(42, now - previousFrame) : 0;
    previousFrame = now;
    const idle = selectedCountry !== usa && !gesture && !coast && !destination && !motion.matches && now >= idleAt;
    if (coast) {
      longitude += coast.x * elapsed;
      latitude = clampPitch(latitude + coast.y * elapsed);
      const decay = Math.exp(-elapsed / 130);
      coast.x *= decay;
      coast.y *= decay;
      navigate();
      if (Math.hypot(coast.x, coast.y) < .008) {
        coast = null;
        pauseSpin();
      }
    } else if (destination) {
      const dx = destination.longitude - longitude, dy = destination.latitude - latitude;
      const settled = motion.matches || Math.hypot(dx, dy) < .12;
      longitude += settled ? dx : dx * .24;
      latitude += settled ? dy : dy * .24;
      if (settled) destination = null;
    } else if (idle) {
      longitude += elapsed * .0016;
    }
    if (!idle || now - lastPaint >= renderer.idleFrameMs) {
      paint();
      lastPaint = now;
    }
    if (idle || coast || destination) schedule();
    else previousFrame = 0;
  }

  document.addEventListener('visibilitychange', () => {
    previousFrame = 0;
    schedule();
  });
  motion.addEventListener('change', () => { if (motion.matches) coast = null; schedule(); });

  function start(event: PointerEvent) {
    if (event.button !== 0 || gesture || (event.target instanceof Element && event.target.closest('.country-marker, .territory-controls'))) return;
    pauseSpin();
    coast = destination = null;
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp,
      left: longitude, top: latitude, vx: 0, vy: 0, moved: false,
    };
    if (event.currentTarget instanceof Element) event.currentTarget.setPointerCapture(event.pointerId);
    earth.dataset.grabbing = '';
  }

  function move(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    const nextLongitude = gesture.left - dx * .59;
    const nextLatitude = clampPitch(gesture.top + dy * .48);
    const dt = Math.max(12, event.timeStamp - gesture.time);
    const velocity = (delta: number, previous: number) => Math.max(-.17, Math.min(.17, (delta / dt + previous) / 2));
    gesture.vx = velocity(nextLongitude - longitude, gesture.vx);
    gesture.vy = velocity(nextLatitude - latitude, gesture.vy);
    gesture.time = event.timeStamp;
    if (!gesture.moved) hint.dataset.dismissed = '';
    gesture.moved = true;
    longitude = nextLongitude;
    latitude = nextLatitude;
    navigate();
    schedule();
  }

  function finish(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return;
    if (event.type === 'pointerup' && gesture.moved && !motion.matches && event.timeStamp - gesture.time < 90) {
      if (Math.hypot(gesture.vx, gesture.vy) > .012) coast = { x: gesture.vx, y: gesture.vy };
    }
    gesture = null;
    delete earth.dataset.grabbing;
    pauseSpin();
    schedule();
  }

  for (const surface of [earth, control]) {
    surface.addEventListener('pointerdown', start);
    surface.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) surface.addEventListener(type, finish);
  }

  const arrows: Record<string, [number, number] | undefined> = { ArrowLeft: [-25, 0], ArrowRight: [25, 0], ArrowUp: [0, 20], ArrowDown: [0, -20] };
  control.addEventListener('keydown', event => {
    if (event.altKey && event.key === 'Enter') {
      event.preventDefault();
      onAsk({ question: 'Tell me', scope: ' about regional navigation', label: 'Earth', icon: 'globe' });
      return;
    }
    const delta = arrows[event.key];
    if (!delta) return;
    event.preventDefault();
    pauseSpin();
    coast = destination = null;
    longitude += delta[0];
    latitude = clampPitch(latitude + delta[1]);
    navigate();
    schedule();
  });

  return {
    updateMarkets(transactions: readonly Transaction[]) {
      const available = countriesWithRevenue(transactions);
      for (const [name, { button }] of markers) {
        if (available.has(name)) continue;
        button.remove();
        markers.delete(name);
      }
      for (const name of available) {
        if (markers.has(name)) continue;
        const market = marketByName.get(name);
        if (market) markers.set(name, { market, ...makeMarker(market) });
      }
      const usPin = markers.get(usa)?.button;
      if (usPin && usPin.nextElementSibling !== territoryControls) usPin.after(territoryControls);
      if (renderer && visible) paint();
    },
    select(country: string, region: string) {
      selectedCountry = country;
      earth.toggleAttribute('data-us-selected', country === usa);
      for (const [name, { button }] of markers) button.setAttribute('aria-pressed', String(country === name));
      for (const { name, button } of territories) button.setAttribute('aria-pressed', String(country === usa && region === name));
      schedule();
    },
    orient(continent: string, country = '', hold = true) {
      const market = marketByName.get(country);
      const [x, y] = continentCenters[continent as Continent] ?? [-108, 23];
      if (hold) pauseSpin();
      coast = null;
      destination = {
        longitude: longitude + normalizeLongitude((market?.longitude ?? x) - longitude),
        latitude: market?.latitude ?? y,
      };
      schedule();
    },
  };
}
