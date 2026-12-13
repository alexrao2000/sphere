import { continentFor, countryFor } from './markets.ts';
import type { Transaction } from './money.ts';

const transactionIdPattern = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const rowKeys = ['rep', 'region', 'customer', 'currency'] as const;
const dimensionKeys = [...rowKeys, 'continent', 'country'] as const;
const dateKeys = ['from', 'until'] as const;
const amountKeys = ['minCents', 'maxCents'] as const;

const filterKeys = ['transactionId', ...dimensionKeys, ...dateKeys, ...amountKeys] as const;
export type TransactionFilters = Partial<Record<(typeof dimensionKeys)[number] | (typeof dateKeys)[number] | 'transactionId', string>
  & Record<(typeof amountKeys)[number], number>>;

export function transactionViewUrl(filters: TransactionFilters) {
  const params = new URLSearchParams({ view: 'transactions' });
  for (const key of filterKeys) {
    const value = filters[key];
    if (value !== undefined) params.set(key, String(value));
  }
  return `/?${params}#transactions-heading`;
}

export function transactionViewFilters(search: string): TransactionFilters | null {
  const params = new URLSearchParams(search);
  if (params.get('view') !== 'transactions') return null;
  const filters: TransactionFilters = {};
  const transactionId = params.get('transactionId');
  if (transactionId !== null) {
    if (!transactionIdPattern.test(transactionId)) return null;
    filters.transactionId = transactionId;
  }
  for (const key of dimensionKeys) {
    const value = params.get(key);
    if (value && value.length <= 100) filters[key] = value;
  }
  for (const key of dateKeys) {
    const value = params.get(key);
    if (value && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(value) && Number.isFinite(Date.parse(value))) filters[key] = value;
  }
  for (const key of amountKeys) {
    const value = params.get(key);
    if (value && /^\d{1,10}$/.test(value)) filters[key] = Number(value);
  }
  return filters;
}

export function matchesTransaction(row: Transaction, filters: TransactionFilters) {
  return (!filters.transactionId || filters.transactionId === row.id) && rowKeys.every(key => !filters[key] || filters[key] === row[key]) &&
    (!filters.country || filters.country === (row.country ?? countryFor(row))) &&
    (!filters.continent || filters.continent === continentFor(row)) &&
    (!filters.from || row.date.slice(0, filters.from.length) >= filters.from) &&
    (!filters.until || row.date.slice(0, filters.until.length) < filters.until) &&
    (filters.minCents === undefined || row.amountCents >= filters.minCents) &&
    (filters.maxCents === undefined || row.amountCents <= filters.maxCents);
}
