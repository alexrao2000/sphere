import { salesMetrics, type Transaction } from '../shared/money.ts';

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

type ObservationOptions = { metrics?: readonly string[]; groupBy?: readonly string[]; scope?: string };

export function relatedSalesObservation(rows: readonly Transaction[], useNative: boolean, {
  metrics = [], groupBy = [], scope = 'Among these deals',
}: ObservationOptions = {}) {
  if (rows.length < 5 || groupBy.includes('deal')) return;
  const { revenueCents, largestCents, repeatCustomers } = salesMetrics(rows, useNative);
  const largestShare = largestCents / revenueCents;
  if (!metrics.some(metric => ['largest', 'maximum'].includes(metric)) && largestShare >= 0.25) {
    return `${scope}, the largest deal accounted for ${percent.format(largestShare)} of revenue.`;
  }
  if (!groupBy.includes('customer') && !metrics.some(metric => ['repeat', 'repeatCustomers'].includes(metric)) && repeatCustomers >= 2) {
    return `${scope}, ${repeatCustomers.toLocaleString('en-US')} customers had more than one transaction.`;
  }
}
