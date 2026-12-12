import { continentFor, countryFor } from './markets.js';

const dimensionKeys = ['rep', 'region', 'customer', 'currency', 'continent', 'country'];
const dateKeys = ['from', 'until'];
const amountKeys = ['minCents', 'maxCents'];

export function transactionViewUrl(filters) {
  const params = new URLSearchParams({ view: 'transactions' });
  for (const key of [...dimensionKeys, ...dateKeys, ...amountKeys]) {
    if (filters[key] !== undefined) params.set(key, filters[key]);
  }
  return `/?${params}#transactions-heading`;
}

export function transactionViewFilters(search) {
  const params = new URLSearchParams(search);
  if (params.get('view') !== 'transactions') return null;
  const filters = {};
  for (const key of dimensionKeys) {
    const value = params.get(key);
    if (value && value.length <= 100) filters[key] = value;
  }
  for (const key of dateKeys) {
    const value = params.get(key);
    if (/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(value) && Number.isFinite(Date.parse(value))) filters[key] = value;
  }
  for (const key of amountKeys) {
    const value = params.get(key);
    if (/^\d{1,10}$/.test(value)) filters[key] = Number(value);
  }
  return filters;
}

export function matchesTransaction(row, filters) {
  const fields = ['rep', 'region', 'customer', 'currency'];
  return fields.every(key => !filters[key] || filters[key] === row[key]) &&
    (!filters.country || filters.country === (row.country ?? countryFor(row))) &&
    (!filters.continent || filters.continent === continentFor(row)) &&
    (!filters.from || row.date.slice(0, filters.from.length) >= filters.from) &&
    (!filters.until || row.date.slice(0, filters.until.length) < filters.until) &&
    (filters.minCents === undefined || row.amountCents >= filters.minCents) &&
    (filters.maxCents === undefined || row.amountCents <= filters.maxCents);
}
