export function matchesTransaction(row, filters) {
  const fields = ['rep', 'region', 'customer', 'currency'];
  return fields.every(key => !filters[key] || filters[key] === row[key]) &&
    (!filters.from || row.date.slice(0, filters.from.length) >= filters.from) &&
    (!filters.until || row.date.slice(0, filters.until.length) < filters.until) &&
    (filters.minCents === undefined || row.amountCents >= filters.minCents) &&
    (filters.maxCents === undefined || row.amountCents <= filters.maxCents);
}
