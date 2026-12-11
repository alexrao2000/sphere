export const regions = ['West', 'East', 'Central', 'International'];
export const rates = { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.74 };
export const currencies = Object.keys(rates);
export const dayMs = 86400000;
const baselineSize = 15;
const minimumBaseline = 10;
const driftThreshold = 0.15;

export function day(date) {
  return date.toISOString().slice(0, 10);
}

export function usdCents(transaction) {
  return Math.round(transaction.amountCents * rates[transaction.currency]);
}

export function parseCents(value) {
  if (typeof value !== 'string' || !/^\d{1,8}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fractional = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
  return cents > 0 && cents <= 1_000_000_000 ? cents : null;
}

export function summarize(transactions, now) {
  const regionTotals = Object.fromEntries(regions.map(region => [region, 0]));
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const firstWeek = monday.getTime() - 11 * 7 * dayMs;
  const weeks = Array.from({ length: 12 }, (_, index) => ({
    date: day(new Date(firstWeek + index * 7 * dayMs)), revenueCents: 0,
  }));
  let revenueCents = 0;
  for (const row of transactions) {
    const cents = usdCents(row);
    revenueCents += cents;
    regionTotals[row.region] += cents;
    const week = Math.floor((Date.parse(row.date) - firstWeek) / (7 * dayMs));
    if (weeks[week]) weeks[week].revenueCents += cents;
  }
  return {
    revenueCents,
    count: transactions.length,
    averageCents: transactions.length ? Math.round(revenueCents / transactions.length) : 0,
    regions: regionTotals,
    weeks,
  };
}

export function detectDrift(transaction, previous) {
  const sample = previous.slice(0, baselineSize);
  if (sample.length < minimumBaseline) return null;
  const sum = sample.reduce((total, row) => total + row.amountCents, 0);
  const before = sum / sample.length;
  const displaced = sample.length === baselineSize ? sample.at(-1).amountCents : 0;
  const after = (sum + transaction.amountCents - displaced) / Math.min(sample.length + 1, baselineSize);
  const change = (after - before) / before;
  if (Math.abs(change) < driftThreshold) return null;
  return {
    id: transaction.id,
    date: transaction.date,
    customer: transaction.customer,
    dealCents: transaction.amountCents,
    region: transaction.region,
    currency: transaction.currency,
    beforeCents: Math.round(before),
    afterCents: Math.round(after),
    percent: Math.round(change * 1000) / 10,
    sampleSize: sample.length,
  };
}
