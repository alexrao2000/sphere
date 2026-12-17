import { maxTransactionAmountCents, rates, salesMetrics, transactionAmountPattern, usdCents, type Currency, type Transaction } from '../shared/money.ts';
import { isoDay, utcWeekStart, weekMs } from '../shared/dates.ts';

export { rates, usdCents };
export const regions = ['West', 'East', 'Central', 'International'] as const;
export const currencies = Object.keys(rates) as Currency[];
export const driftWindow = 15;
export const minimumBaseline = 10;
export const driftThreshold = 0.15;

export function customerName(input: unknown): string | null {
  const name = typeof input === 'string' ? input.trim() : '';
  return name && name.length <= 80 && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
}

const transactionAmountRegex = new RegExp(`^${transactionAmountPattern}$`);

export function parseCents(value: unknown): number | null {
  if (typeof value !== 'string' || !transactionAmountRegex.test(value)) return null;
  const [whole, fractional = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
  return cents > 0 && cents <= maxTransactionAmountCents ? cents : null;
}

export function summarize(transactions: readonly Transaction[], now: Date) {
  const regionSales = new Map<string, Transaction[]>(regions.map(region => [region, []]));
  const firstWeek = utcWeekStart(now) - 11 * weekMs;
  const weeks = Array.from({ length: 12 }, (_, index) => ({
    date: isoDay(firstWeek + index * weekMs), revenueCents: 0,
  }));
  for (const row of transactions) {
    regionSales.get(row.region)?.push(row);
    const cents = usdCents(row);
    const week = Math.floor((Date.parse(row.date) - firstWeek) / weekMs);
    if (weeks[week]) weeks[week].revenueCents += cents;
  }
  const territories = Object.fromEntries(regions.map(region => [region, salesMetrics(regionSales.get(region) ?? [])]));
  return {
    ...salesMetrics(transactions), territories, weeks,
    regions: Object.fromEntries(regions.map(region => [region, territories[region].revenueCents])),
  };
}

export function dealSizeChange(transaction: Pick<Transaction, 'amountCents'>, previous: readonly Pick<Transaction, 'amountCents'>[]) {
  const sample = previous.slice(0, driftWindow);
  const sum = sample.reduce((total, row) => total + row.amountCents, 0);
  const before = sample.length ? sum / sample.length : null;
  const displaced = sample.length === driftWindow ? sample[driftWindow - 1].amountCents : 0;
  const updatedSampleSize = Math.min(sample.length + 1, driftWindow);
  const after = (sum + transaction.amountCents - displaced) / updatedSampleSize;
  return {
    beforeCents: before === null ? null : Math.round(before),
    afterCents: Math.round(after), updatedSampleSize,
    change: before === null ? null : (after - before) / before,
    sampleSize: sample.length,
  };
}

export type TransactionObservation = ReturnType<typeof dealSizeChange> & { firstWorkspaceDeal?: true };

export function detectDrift(transaction: Transaction, previous: readonly Pick<Transaction, 'amountCents'>[], comparison = dealSizeChange(transaction, previous)) {
  const { beforeCents, afterCents, change, sampleSize } = comparison;
  if (sampleSize < minimumBaseline || change === null || Math.abs(change) < driftThreshold) return null;
  return {
    id: transaction.id,
    date: transaction.date,
    customer: transaction.customer,
    dealCents: transaction.amountCents,
    region: transaction.region,
    currency: transaction.currency,
    beforeCents,
    afterCents,
    percent: Math.round(change * 1000) / 10,
    sampleSize,
    thresholdPercent: driftThreshold * 100,
  };
}
