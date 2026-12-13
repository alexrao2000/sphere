import { countryLocations } from './country-locations.ts';
import type { Transaction } from './money.ts';
import { continentByCode } from './geography.ts';

export const markets = countryLocations
  .map(([code, name, latitude, longitude]) => ({ code, name, latitude, longitude, continent: continentByCode.get(code) }))
  .sort((left, right) => left.name.localeCompare(right.name, 'en'));
export const marketByName = new Map(markets.map(market => [market.name, market]));

export function countriesWithRevenue(transactions: readonly Pick<Transaction, 'amountCents' | 'country'>[]) {
  return new Set(transactions.flatMap(({ amountCents, country }) =>
    amountCents > 0 && country && marketByName.has(country) ? [country] : []));
}

const names = Object.fromEntries(markets.map(market => [market.code, market.name]));
const assignments: Partial<Record<string, readonly string[]>> = {
  West: ['US', 'US', 'US', 'MX'],
  Central: ['CA', 'US', 'CA'],
  East: ['US', 'US', 'US', 'BS'],
};
const international = { GBP: ['GB'], EUR: ['FR', 'DE', 'ES', 'NL'], USD: ['GB', 'SG', 'AU', 'JP'], CAD: ['CA'] };

type MarketAssignment = Pick<Transaction, 'country' | 'region' | 'currency' | 'customer'>;

export function countryFor(row: MarketAssignment) {
  if (row.country != null) return row.country;
  const choices = row.region === 'International' ? international[row.currency]
    : row.region === 'Central' && row.currency === 'CAD' ? ['CA'] : assignments[row.region];
  if (!choices) return '';
  let hash = 0;
  for (const char of row.customer.trim().toLowerCase()) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return names[choices[hash % choices.length]];
}

export function continentFor(row: MarketAssignment) {
  return marketByName.get(countryFor(row))?.continent || '';
}
