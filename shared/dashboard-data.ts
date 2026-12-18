import { isoDay, utcWeekStart, weekMs } from './dates.ts';
import { salesMetrics, usdCents, type Transaction } from './money.ts';
import type { detectDrift } from '../server/sales.ts';

export const regions = ['West', 'East', 'Central', 'International'] as const;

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

export type DashboardInsight = NonNullable<ReturnType<typeof detectDrift>>;
export type DashboardSnapshot = {
  revision: number;
  asOf: string;
  transactions: Transaction[];
  analytics: ReturnType<typeof summarize>;
  insights: DashboardInsight[];
  seedSource?: string;
  simulationRunning: boolean;
};

export type TransactionUpdate = { kind: 'upsert'; transaction: Transaction } | { kind: 'delete'; id: string };
export type DashboardUpdate = {
  revision: number;
  asOf: string;
  transaction?: TransactionUpdate;
  // Replace the bounded insight window when a commit can change its membership.
  insights?: DashboardInsight[];
  simulationRunning?: boolean;
};

export function applyDashboardUpdate(snapshot: DashboardSnapshot, update: DashboardUpdate): DashboardSnapshot | null {
  if (update.revision <= snapshot.revision) return snapshot;
  if (update.revision !== snapshot.revision + 1) return null;

  let transactions = snapshot.transactions;
  const change = update.transaction;
  if (change) {
    transactions = [...transactions];
    const id = change.kind === 'delete' ? change.id : change.transaction.id;
    const index = transactions.findIndex(row => row.id === id);
    if (change.kind === 'delete') {
      if (index !== -1) transactions.splice(index, 1);
    } else if (index !== -1 && transactions[index].date === change.transaction.date) {
      // Editing a row retains its original insertion order for equal timestamps.
      transactions[index] = change.transaction;
    } else {
      if (index !== -1) transactions.splice(index, 1);
      const next = transactions.findIndex(row => row.date <= change.transaction.date);
      transactions.splice(next === -1 ? transactions.length : next, 0, change.transaction);
    }
  }
  const now = new Date(update.asOf);
  const changedWeek = utcWeekStart(now) !== utcWeekStart(new Date(snapshot.asOf));
  return {
    ...snapshot,
    revision: update.revision,
    asOf: update.asOf,
    transactions,
    analytics: change || changedWeek ? summarize(transactions, now) : snapshot.analytics,
    insights: update.insights ?? snapshot.insights,
    simulationRunning: update.simulationRunning ?? snapshot.simulationRunning,
  };
}
