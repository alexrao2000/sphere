import { countryLocations } from './country-locations.js';
import { continentByCode } from './geography.js';

export const markets = countryLocations
  .map(([code, name, latitude, longitude]) => ({ code, name, latitude, longitude, continent: continentByCode.get(code) }))
  .sort((left, right) => left.name.localeCompare(right.name, 'en'));
export const marketByName = new Map(markets.map(market => [market.name, market]));

export function countriesWithRevenue(transactions) {
  return new Set(transactions.filter(row => row.amountCents > 0 && marketByName.has(row.country)).map(row => row.country));
}

const names = Object.fromEntries(markets.map(market => [market.code, market.name]));
const assignments = {
  West: ['US', 'US', 'US', 'MX'],
  Central: ['CA', 'US', 'CA'],
  East: ['US', 'US', 'US', 'BS'],
};
const international = { GBP: ['GB'], EUR: ['FR', 'DE', 'ES', 'NL'], USD: ['GB', 'SG', 'AU', 'JP'], CAD: ['CA'] };

export function countryFor(row) {
  if (row.country != null) return row.country;
  const choices = row.region === 'International' ? international[row.currency]
    : row.region === 'Central' && row.currency === 'CAD' ? ['CA'] : assignments[row.region];
  if (!choices) return '';
  let hash = 0;
  for (const char of row.customer.trim().toLowerCase()) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return names[choices[hash % choices.length]];
}

export function continentFor(row) {
  return marketByName.get(countryFor(row))?.continent || '';
}
