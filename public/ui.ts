import { dayMs } from '../shared/dates.ts';

import type { TransactionFilters } from '../shared/filters.ts';

const icons: Record<string, string> = {
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 13h6m-6 4h6"/>',
  note: '<path d="M12 20H5V4h14v9m-11-5h8m-8 4h5m1 7 1-3 4-4 2 2-4 4-3 1Z"/>',
  table: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M3 14.5h18M10 10v9"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 4v4m8-4v4M4 10h16m-8 4h.01"/>',
  paperclip: '<path d="m8 12 6-6a3 3 0 0 1 4 4l-8 8a4.5 4.5 0 0 1-6-6l8-8m-4 8-1.5 1.5a1.5 1.5 0 0 0 2 2L15 9"/>',
  history: '<path d="M4 4v5h5M4.5 9A8 8 0 1 1 4 15m8-7v5l3 2"/>',
  undo: '<path d="M9 14 4 9l5-5M4 9h10a5 5 0 0 1 0 10h-3"/>',
  pin: '<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  'zoom-out': '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4M8 10.5h5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13 13 0 0 0 0 18m0-18a13 13 0 0 1 0 18"/>',
  'North America': '<path fill="currentColor" stroke="none" d="m2 6 4-2 3 1 4-2 5 1 4 3-3 3-2 3-4 1-2 3 3 3-1 1-4-3-2-4-4-3 1-2-2-1z"/>',
  'South America': '<path fill="currentColor" stroke="none" d="m6 3 5 1 3 3 5 2-1 5-4 3-2 5-2-2v-4l-3-3-1-3-2-3z"/>',
  Europe: '<path fill="currentColor" stroke="none" d="m4 8 3-2 2 2-1 3H4zm6-2 3-4 3 1-2 5 3 2 5-1-1 4-4 1-1 4-2-1-1-3-3 1-2 4-5-1 1-4 4-1 2-3z"/>',
  Africa: '<path fill="currentColor" stroke="none" d="m6 3 7 1 3 3 3 1 2 3-3 2-2 5-3 4-3-2-1-5-5-1-2-4 2-5zm14 13 1 1-1 4-2 1z"/>',
  Asia: '<path fill="currentColor" stroke="none" d="m2 7 4-2 5 1 2-3 8 2 2 3-4 2-1 3-3 2 1 4-2 2-2-4-2-2-3 2-1-4-4-1z"/>',
  Oceania: '<path fill="currentColor" stroke="none" d="m3 10 4-2 2-2 3 2 2-3 2 5 2 3-2 5-3 1-4-3-5 2-2-4zm19 5 1 3-2 3-2-1z"/>',
  Antarctica: '<path fill="currentColor" stroke="none" d="m2 11 3-1 2 2 4-3 5 1 3-2 3 3-2 2-1 4-4-1-3 2-4-1-2-3-3 1z"/>',
  overview: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  julie: '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-9.5A7.5 7.5 0 0 1 10.5 4h2A7.5 7.5 0 0 1 20 11.5Z"/><path d="M8.5 10.3h.01m5.9 0h.01" stroke-width="2.5"/><path d="M8.5 13.4q3 3.6 5.9 0"/>',
  expand: '<path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m13-5v4a1 1 0 0 1-1 1h-4"/>',
  dock: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M11 11h10m-10 0v9"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16m3-11h1m-1 5h1"/>',
  resize: '<path d="M6 14V6h8M6 6l8 8"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M3 13h18m-11 0v2h4v-2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="m8 5 12 7-12 7V5z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'arrow-up': '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  'arrow-left': '<path d="M19 12H5m6-6-6 6 6 6"/>',
  revenue: '<circle cx="12" cy="12" r="9"/><path d="M15 8.5h-4.75a1.75 1.75 0 0 0 0 3.5h3.5a1.75 1.75 0 0 1 0 3.5H9M12 7v10"/>',
  stack: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  trend: '<path d="m3 17 6-6 4 4 7-8m-5 0h5v5"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m0-15a3 3 0 0 1 0 6m5 9v-2a4 4 0 0 0-3-4"/>',
  repeat: '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3"/>',
  sparkles: '<path d="M9.2 4.2 11 8.8l4.6 1.8-4.6 1.8-1.8 4.6-1.8-4.6-4.6-1.8 4.6-1.8 1.8-4.6ZM17.8 3l.8 2.3 2.4.9-2.4.9-.8 2.3-.9-2.3-2.3-.9 2.3-.9.9-2.3ZM17.5 13l1.2 3.2 3.3 1.3-3.3 1.2-1.2 3.3-1.2-3.3-3.3-1.2 3.3-1.3 1.2-3.2Z"/>',
  filter: '<path d="M3 5h18l-7 8v5l-4 2v-7L3 5Z"/>',
  'filter-clear': '<path d="M3 5h15l-6 7v5l-3 2v-7L3 5Zm13 9 5 5m0-5-5 5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.7 9a2.4 2.4 0 1 1 3.5 2.1c-.8.4-1.2.9-1.2 1.9m0 3h.01"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  alert: '<path d="M12 22a2 2 0 0 0 2-2m-4 0a2 2 0 0 0 2 2m6-10a6 6 0 1 0-12 0c0 4-2 5-2 5h16s-2-1-2-5Z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  right: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
};

export const byId = (id?: string) => id ? document.getElementById(id) : null;

export function requireElement<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document) {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing interface element: ${selector}`);
  return element;
}

export function icon(name: string) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

export function safe(value: unknown) {
  return String(value).replace(/[&<>"']/g, char => (({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[char]));
}

export function money(cents: number, currency = 'USD', fraction = 0) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency, minimumFractionDigits: fraction, maximumFractionDigits: fraction,
  }).format(cents / 100);
}

export const compactMoney = (cents: number, currency = 'USD') => new Intl.NumberFormat('en-US', {
  style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1,
}).format(cents / 100);

export const shortDate = (value: string | number | Date) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric',
}).format(new Date(value));

const localTime = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});
export const localDateTime = (value: string | number | Date) => localTime.format(new Date(value));

const fieldLabels = { customer: 'Customer', rep: 'Rep', region: 'Region', continent: 'Continent', country: 'Country', currency: 'Currency' } as const;

export function describeFilters(filters: TransactionFilters = {}) {
  const parts: Array<{ keys: (keyof TransactionFilters)[]; label: string }> = [];
  if (filters.transactionId) parts.push({ keys: ['transactionId'], label: 'Triggering transaction' });
  for (const key of Object.keys(fieldLabels) as (keyof typeof fieldLabels)[]) {
    const label = fieldLabels[key];
    if (filters[key]) parts.push({ keys: [key], label: `${label} · ${filters[key]}` });
  }
  if (filters.from?.includes('T') || filters.until?.includes('T')) {
    const label = [
      filters.from && `From ${localDateTime(filters.from)}`,
      filters.until && `Until ${localDateTime(filters.until)}`,
    ].filter(Boolean).join(' · ');
    parts.push({ keys: ['from', 'until'], label });
  } else if (filters.from || filters.until) {
    const lastDay = filters.until ? new Date(Date.parse(filters.until) - dayMs) : null;
    const label = filters.from && lastDay && filters.from === lastDay.toISOString().slice(0, 10)
      ? shortDate(filters.from)
      : [filters.from && `From ${shortDate(filters.from)}`, lastDay && `Through ${shortDate(lastDay)}`].filter(Boolean).join(' · ');
    parts.push({ keys: ['from', 'until'], label });
  }
  if (filters.minCents !== undefined) parts.push({ keys: ['minCents'], label: amountLabel(filters.minCents, filters.currency, true) });
  if (filters.maxCents !== undefined) parts.push({ keys: ['maxCents'], label: amountLabel(filters.maxCents, filters.currency, false) });
  return parts;
}

function amountLabel(bound: number, currency: string | undefined, minimum: boolean) {
  const strict = bound % 100 === (minimum ? 1 : 99);
  const amount = strict ? bound + (minimum ? -1 : 1) : bound;
  const comparison = minimum ? (strict ? 'Over' : 'At least') : (strict ? 'Under' : 'At most');
  return `${comparison} ${currency ? money(amount, currency, amount % 100 ? 2 : 0) : (amount / 100).toLocaleString('en-US')}`;
}

export function getStored<T>(storage: Storage, key: string, fallback: T): T {
  try {
    const stored = storage.getItem(key);
    return stored === null ? fallback : JSON.parse(stored) ?? fallback;
  }
  catch { return fallback; }
}

export function putStored(storage: Storage, key: string, value: unknown) {
  try { storage.setItem(key, JSON.stringify(value)); }
  catch { /* The app still works if browser storage is disabled. */ }
}

export async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  const options = body ? {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  } : {};
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed. Please try again.');
  return data;
}
