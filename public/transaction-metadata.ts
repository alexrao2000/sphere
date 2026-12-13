import type { Transaction } from '../shared/money.ts';
import { localDateTime, money } from './ui.ts';

export function transactionAmount(row: Transaction) {
  return `${money(row.amountCents, row.currency, 2)} ${row.currency}`;
}

export function transactionMetadata(row: Transaction, { customer = false, date = false } = {}) {
  const fields = [
    ...(customer ? [{ symbol: 'briefcase', label: 'Client', value: row.customer }] : []),
    { symbol: 'revenue', label: 'Amount', value: transactionAmount(row) },
    ...(date ? [{ symbol: 'calendar', label: 'Date', value: localDateTime(row.date) }] : []),
    { symbol: 'pin', label: 'Region', value: row.region },
    { symbol: 'globe', label: 'Country', value: row.country },
    { symbol: 'people', label: 'Sales Rep', value: row.rep },
  ];
  return fields.filter(field => Boolean(field.value));
}
