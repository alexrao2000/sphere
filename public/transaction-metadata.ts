import { usdCents, type Transaction } from '../shared/money.ts';
import { localDateTime, money } from './ui.ts';

export function transactionAmount(row: Transaction) {
  return `${money(row.amountCents, row.currency, 2)} ${row.currency}`;
}

export function conversionDetail(row: Transaction) {
  if (row.currency === 'USD' || row.conversionRate == null || !row.conversionTimestamp) return undefined;
  const source = row.conversionSource?.startsWith('frankfurter') ? 'Frankfurter reference rate' : 'Demo rate';
  return `${money(usdCents(row), 'USD', 2)} USD · ${row.conversionRate} USD/${row.currency} · ${row.conversionTimestamp.slice(0, 10)} · ${source}`;
}

export function transactionMetadata(row: Transaction, { customer = false, date = false, conversion = false } = {}) {
  const fields = [
    ...(customer ? [{ symbol: 'briefcase', label: 'Client', value: row.customer }] : []),
    { symbol: 'revenue', label: 'Amount', value: transactionAmount(row) },
    ...(conversion && conversionDetail(row) ? [{ symbol: 'revenue', label: 'USD conversion', value: conversionDetail(row) }] : []),
    ...(date ? [{ symbol: 'calendar', label: 'Date', value: localDateTime(row.date) }] : []),
    { symbol: 'pin', label: 'Region', value: row.region },
    { symbol: 'globe', label: 'Country', value: row.country },
    { symbol: 'people', label: 'Sales Rep', value: row.rep },
  ];
  return fields.filter(field => Boolean(field.value));
}
