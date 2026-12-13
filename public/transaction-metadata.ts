import type { Transaction } from '../shared/money.ts';
import { icon, localDateTime, money } from './ui.js';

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

export function mountTransactionMetadata(container: Element, row: Transaction) {
  const metadata = document.createElement('div');
  metadata.className = 'transaction-metadata';
  for (const { symbol, label, value } of transactionMetadata(row, { customer: true })) {
    const field = document.createElement('span');
    field.className = 'transaction-metadata-item';
    field.innerHTML = icon(symbol);
    const name = document.createElement('span');
    name.className = 'visually-hidden';
    name.textContent = label + ' ';
    const text = document.createElement('span');
    text.textContent = value ?? '';
    field.append(name, text);
    metadata.append(field);
  }
  container.append(metadata);
}
