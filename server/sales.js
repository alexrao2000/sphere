import { rates, usdCents } from '../shared/money.js';

export { rates, usdCents };
export const regions = ['West', 'East', 'Central', 'International'];
export const currencies = Object.keys(rates);
export const dayMs = 86400000;
export const driftWindow = 15;
const minimumBaseline = 10;
const driftThreshold = 0.15;

export function day(date) {
  return date.toISOString().slice(0, 10);
}

export function parseCents(value) {
  if (typeof value !== 'string' || !/^\d{1,8}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fractional = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
  return cents > 0 && cents <= 1_000_000_000 ? cents : null;
}

export function summarize(transactions, now) {
  const regionSales = Object.fromEntries(regions.map(region => [region, []]));
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const firstWeek = monday.getTime() - 11 * 7 * dayMs;
  const weeks = Array.from({ length: 12 }, (_, index) => ({
    date: day(new Date(firstWeek + index * 7 * dayMs)), revenueCents: 0,
  }));
  for (const row of transactions) {
    regionSales[row.region]?.push(row);
    const cents = usdCents(row);
    const week = Math.floor((Date.parse(row.date) - firstWeek) / (7 * dayMs));
    if (weeks[week]) weeks[week].revenueCents += cents;
  }
  const territories = Object.fromEntries(regions.map(region => [region, salesMetrics(regionSales[region])]));
  return {
    ...salesMetrics(transactions), territories, weeks,
    regions: Object.fromEntries(regions.map(region => [region, territories[region].revenueCents])),
  };
}

function salesMetrics(transactions) {
  let revenueCents = 0;
  let largestCents = 0;
  const activeReps = new Set();
  const customers = new Map();
  for (const row of transactions) {
    const cents = usdCents(row);
    revenueCents += cents;
    largestCents = Math.max(largestCents, cents);
    activeReps.add(row.rep);
    const customer = row.customer.toLowerCase();
    customers.set(customer, (customers.get(customer) ?? 0) + 1);
  }
  return {
    revenueCents,
    count: transactions.length,
    averageCents: transactions.length ? Math.round(revenueCents / transactions.length) : 0,
    largestCents,
    activeReps: activeReps.size,
    repeatCustomers: [...customers.values()].filter(count => count > 1).length,
  };
}

export function detectDrift(transaction, previous) {
  const sample = previous.slice(0, driftWindow);
  if (sample.length < minimumBaseline) return null;
  const sum = sample.reduce((total, row) => total + row.amountCents, 0);
  const before = sum / sample.length;
  const displaced = sample.length === driftWindow ? sample.at(-1).amountCents : 0;
  const after = (sum + transaction.amountCents - displaced) / Math.min(sample.length + 1, driftWindow);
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
