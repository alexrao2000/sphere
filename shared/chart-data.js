import { matchesTransaction } from './filters.js';
import { continentFor } from './markets.js';
import { rates, usdCents } from './money.js';

const dayMs = 86_400_000;
const weekMs = 7 * dayMs;
const isoDay = time => new Date(time).toISOString().slice(0, 10);
const dateLabels = {
  week: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }),
  month: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', year: '2-digit' }),
};
export const isTimeGroup = group => Object.hasOwn(dateLabels, group);

function bucketStart(time, group) {
  const date = new Date(time);
  if (group === 'week') {
    return Date.parse(isoDay(time)) - ((date.getUTCDay() + 6) % 7) * dayMs;
  }
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

function nextBucket(start, group) {
  if (group === 'week') return start + weekMs;
  const date = new Date(start);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

function dateLabel(key, group) {
  return dateLabels[group].format(new Date(key));
}

export function chartDateRange(asOf, period) {
  const today = Date.parse(asOf.slice(0, 10));
  const until = isoDay(today + dayMs);
  const from = period === 'all' ? undefined : period === 'year' ? `${asOf.slice(0, 4)}-01-01`
    : isoDay(bucketStart(today, 'week') - (Number(period) - 1) * weekMs);
  return { from, until };
}

export function chartData(transactions, regions, asOf, { metric, group, period, continent, region, country, displayCurrency = 'USD' }) {
  const { from, until } = chartDateRange(asOf, period);
  const endDate = Date.parse(until);
  const scope = { ...(from && { from }), until, ...(region && { region }), ...(continent && { continent }), ...(country && { country }) };
  const rows = transactions.filter(row => matchesTransaction(row, scope));
  if (!rows.length) return [];
  const rate = Object.hasOwn(rates, displayCurrency) ? rates[displayCurrency] : rates.USD;

  const bins = new Map();
  const groupedByTime = isTimeGroup(group);
  const clientDays = group === 'customer-day';
  const categoryKey = row => group === 'continent' ? continentFor(row) : row[group];
  if (groupedByTime) {
    const firstDate = from ?? rows.reduce((earliest, row) => row.date < earliest ? row.date : earliest, until);
    for (let start = bucketStart(Date.parse(firstDate), group); start < endDate; start = nextBucket(start, group)) {
      const key = isoDay(start);
      const end = isoDay(nextBucket(start, group));
      bins.set(key, {
        key, label: dateLabel(key, group), count: 0, cents: 0,
        filters: { ...scope, from: from && from > key ? from : key, until: end < until ? end : until },
      });
    }
  } else if (!clientDays) {
    const names = group === 'region' ? (region ? [region] : regions)
      : [...new Set(rows.map(categoryKey).filter(Boolean))].sort();
    for (const name of names) {
      bins.set(name, { key: name, label: name, filters: { ...scope, [group]: name }, count: 0, cents: 0 });
    }
  }

  for (const row of rows) {
    const date = row.date.slice(0, 10);
    const key = clientDays ? `${date}:${row.customer}`
      : groupedByTime ? isoDay(bucketStart(Date.parse(row.date), group)) : categoryKey(row);
    if (clientDays && !bins.has(key)) {
      bins.set(key, {
        key, date, label: row.customer, count: 0, cents: 0,
        filters: { ...scope, customer: row.customer, from: date, until: isoDay(Date.parse(date) + dayMs) },
      });
    }
    const bin = bins.get(key);
    if (!bin) continue;
    bin.count += 1;
    bin.cents += usdCents(row);
  }
  const grouped = [...bins.values()];
  if (clientDays) grouped.sort((a, b) => a.key.localeCompare(b.key));
  return grouped.map(({ cents, ...bin }) => ({
    ...bin,
    value: metric === 'count' ? bin.count : Math.round(cents / rate / (metric === 'average' ? bin.count || 1 : 1)),
  }));
}

export function chartQuestion(metric, filters = {}) {
  const question = {
    revenue: 'Total revenue', count: 'How many transactions', average: 'Average deal size',
    largest: 'Largest deal', reps: 'How many active reps', repeat: 'How many repeat customers',
  }[metric];
  const locations = [filters.region, filters.country, filters.continent].filter(Boolean);
  const from = filters.from ? ` from ${filters.from}` : '';
  const lastDay = filters.until ? isoDay(Date.parse(filters.until) - dayMs) : '';
  const range = from && lastDay ? `${from} to ${lastDay}` : from || (lastDay && ` through ${lastDay}`);
  const geography = locations.length ? ` in ${locations.join(' and in ')}` : '';
  const client = filters.customer ? ` for ${filters.customer}` : '';
  const rep = filters.rep ? ` by ${filters.rep}` : '';
  return { question, scope: client + rep + geography + range,
    label: [filters.customer, filters.rep, filters.country, filters.region, filters.country ? '' : filters.continent, question].filter(Boolean).join(' · '), icon: 'trend' };
}
