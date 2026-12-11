import { matchesTransaction } from './filters.js';
import { usdCents } from './money.js';

const dayMs = 86_400_000;
const weekMs = 7 * dayMs;
const isoDay = time => new Date(time).toISOString().slice(0, 10);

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
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', month: 'short', ...(group === 'week' ? { day: 'numeric' } : { year: '2-digit' }),
  }).format(new Date(key));
}

export function chartData(transactions, regions, asOf, { metric, group, period, region }) {
  const today = Date.parse(asOf.slice(0, 10));
  const until = isoDay(today + dayMs);
  const from = period === 'all' ? undefined : period === 'year' ? `${asOf.slice(0, 4)}-01-01`
    : isoDay(bucketStart(today, 'week') - (Number(period) - 1) * weekMs);
  const scope = { ...(from && { from }), until, ...(region && { region }) };
  const rows = transactions.filter(row => matchesTransaction(row, scope));
  if (!rows.length) return [];

  const bins = new Map();
  if (group === 'region') {
    for (const name of region ? [region] : regions) {
      bins.set(name, { key: name, label: name, filters: { ...scope, region: name }, count: 0, cents: 0 });
    }
  } else {
    const firstDate = from ?? rows.reduce((earliest, row) => row.date < earliest ? row.date : earliest, until);
    for (let start = bucketStart(Date.parse(firstDate), group); start <= today; start = nextBucket(start, group)) {
      const key = isoDay(start);
      const end = isoDay(nextBucket(start, group));
      bins.set(key, {
        key, label: dateLabel(key, group), count: 0, cents: 0,
        filters: { ...scope, from: from && from > key ? from : key, until: end < until ? end : until },
      });
    }
  }

  for (const row of rows) {
    const key = group === 'region' ? row.region : isoDay(bucketStart(Date.parse(row.date), group));
    const bin = bins.get(key);
    if (!bin) continue;
    bin.count += 1;
    bin.cents += usdCents(row);
  }
  return [...bins.values()].map(({ cents, ...bin }) => ({
    ...bin,
    value: metric === 'count' ? bin.count : metric === 'average' ? Math.round(cents / (bin.count || 1)) : cents,
  }));
}

export function chartQuestion(metric, filters = {}) {
  const question = {
    revenue: 'Total revenue', count: 'How many transactions', average: 'Average deal size',
    largest: 'Largest deal', reps: 'How many active reps', repeat: 'How many repeat customers',
  }[metric];
  const region = filters.region ? ` in ${filters.region}` : '';
  const from = filters.from ? ` from ${filters.from}` : '';
  const lastDay = filters.until ? isoDay(Date.parse(filters.until) - dayMs) : '';
  const range = from && lastDay ? `${from} to ${lastDay}` : from || (lastDay && ` through ${lastDay}`);
  return { question, scope: region + range };
}
