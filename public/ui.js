const icons = {
  logo: '<path d="M4 16h4v5H4zM10 10h4v11h-4zM16 4h4v17h-4z" fill="currentColor" stroke="none"/>',
  overview: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  receipt: '<path d="M6 3h12a1 1 0 0 1 1 1v17l-3.5-2-3.5 2-3.5-2L5 21V4a1 1 0 0 1 1-1Z"/><path d="M9 8h6m-6 4h6"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M3 13h18m-11 0v2h4v-2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'arrow-up': '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  'arrow-left': '<path d="M19 12H5m6-6-6 6 6 6"/>',
  revenue: '<circle cx="12" cy="12" r="9"/><path d="M15 8.5h-4.75a1.75 1.75 0 0 0 0 3.5h3.5a1.75 1.75 0 0 1 0 3.5H9M12 7v10"/>',
  stack: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  trend: '<path d="m3 17 6-6 4 4 7-8m-5 0h5v5"/>',
  sparkles: '<path d="M9.2 4.2 11 8.8l4.6 1.8-4.6 1.8-1.8 4.6-1.8-4.6-4.6-1.8 4.6-1.8 1.8-4.6ZM17.8 3l.8 2.3 2.4.9-2.4.9-.8 2.3-.9-2.3-2.3-.9 2.3-.9.9-2.3ZM17.5 13l1.2 3.2 3.3 1.3-3.3 1.2-1.2 3.3-1.2-3.3-3.3-1.2 3.3-1.3 1.2-3.2Z"/>',
  filter: '<path d="M3 5h18l-7 8v5l-4 2v-7L3 5Z"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  audio: '<path d="M3 10v4h4l5 4V6l-5 4H3Zm13-1a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  alert: '<path d="M12 22a2 2 0 0 0 2-2m-4 0a2 2 0 0 0 2 2m6-10a6 6 0 1 0-12 0c0 4-2 5-2 5h16s-2-1-2-5Z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  right: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
};

export const byId = id => document.getElementById(id);

export function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

export function safe(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

export function money(cents, currency = 'USD', fraction = 0) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency, minimumFractionDigits: fraction, maximumFractionDigits: fraction,
  }).format(cents / 100);
}

export const compactMoney = cents => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
}).format(cents / 100);

export const shortDate = value => new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric',
}).format(new Date(value));

export const fullDate = value => new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
}).format(new Date(value));

const fieldLabels = { customer: 'Customer', rep: 'Rep', region: 'Region', currency: 'Currency' };

export function describeFilters(filters = {}) {
  const parts = [];
  for (const [key, label] of Object.entries(fieldLabels)) {
    if (filters[key]) parts.push({ keys: [key], label: `${label} · ${filters[key]}` });
  }
  if (filters.from || filters.until) {
    const lastDay = filters.until ? new Date(Date.parse(filters.until) - 86400000) : null;
    const label = filters.from && lastDay && filters.from === lastDay.toISOString().slice(0, 10)
      ? shortDate(filters.from)
      : [filters.from && `From ${shortDate(filters.from)}`, lastDay && `Through ${shortDate(lastDay)}`].filter(Boolean).join(' · ');
    parts.push({ keys: ['from', 'until'], label });
  }
  if (filters.minCents !== undefined) parts.push({ keys: ['minCents'], label: amountLabel(filters, true) });
  if (filters.maxCents !== undefined) parts.push({ keys: ['maxCents'], label: amountLabel(filters, false) });
  return parts;
}

function amountLabel(filters, minimum) {
  const bound = minimum ? filters.minCents : filters.maxCents;
  const strict = bound % 100 === (minimum ? 1 : 99);
  const amount = strict ? bound + (minimum ? -1 : 1) : bound;
  const comparison = minimum ? (strict ? 'Over' : 'At least') : (strict ? 'Under' : 'At most');
  const currency = filters.currency;
  return `${comparison} ${currency ? money(amount, currency, amount % 100 ? 2 : 0) : (amount / 100).toLocaleString('en-US')}`;
}

export function getStored(storage, key, fallback) {
  try { return JSON.parse(storage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

export function putStored(storage, key, value) {
  try { storage.setItem(key, JSON.stringify(value)); }
  catch { /* The app still works if browser storage is disabled. */ }
}

export async function api(path, body) {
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
