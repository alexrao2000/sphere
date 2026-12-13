import { createHash } from 'node:crypto';
import { currencies, regions } from './sales.ts';
import { dayMs, utcWeekStart, weekMs } from '../shared/dates.ts';

import type { Currency, Transaction } from '../shared/money.ts';
import type { Model } from './model.ts';

type Region = (typeof regions)[number];
type Rep = { name: string; country: string };
type Territory = { name: Region; currency: Currency; typicalAmount: number; weeklyDeals: number; expansionShare: number; reps: Rep[] };
type Customer = { name: string; region: Region; country: string; segment: keyof typeof segments };
type Scenario = { regions: Territory[]; customers: Customer[]; weeklyMultipliers: number[] };

const demoReps = { 'John Smith': 'West', 'John Doe': 'East', 'Sarah Chen': 'West' };
const marketsByTerritory = {
  West: ['United States', 'Mexico'],
  Central: ['United States', 'Canada'],
  East: ['United States'],
  International: ['India', 'United Kingdom', 'Germany', 'France', 'Japan', 'Australia', 'Singapore', 'Brazil', 'South Africa'],
};
const countrySchema = { type: 'string', enum: [...new Set(Object.values(marketsByTerritory).flat())] };
const segments = { Enterprise: 1.95, Growth: 1.1, SMB: 0.55 };
const scenarioSchema = {
  type: 'object', additionalProperties: false, required: ['regions', 'customers', 'weeklyMultipliers'],
  properties: {
    regions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['name', 'currency', 'typicalAmount', 'weeklyDeals', 'expansionShare', 'reps'],
        properties: {
          name: { type: 'string', enum: regions },
          currency: { type: 'string', enum: currencies },
          typicalAmount: { type: 'integer' },
          weeklyDeals: { type: 'integer' },
          expansionShare: { type: 'number' },
          reps: {
            type: 'array', items: {
              type: 'object', additionalProperties: false, required: ['name', 'country'],
              properties: { name: { type: 'string' }, country: countrySchema },
            },
          },
        },
      },
    },
    customers: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'region', 'country', 'segment'],
        properties: {
          name: { type: 'string' },
          region: { type: 'string', enum: regions },
          country: countrySchema,
          segment: { type: 'string', enum: Object.keys(segments) },
        },
      },
    },
    weeklyMultipliers: { type: 'array', items: { type: 'number' } },
  },
};

function validName(value: unknown, limit: number) {
  return typeof value === 'string' && value.trim() === value && value.length >= 2 && value.length <= limit &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function distinctNames(values: readonly string[]) {
  return new Set(values.map(value => value.toLowerCase())).size === values.length;
}

const marketKey = ({ region, country }: { region: Region; country: string }) => `${region}:${country}`;

function validateScenario(input: unknown) {
  const scenario = input && typeof input === 'object' ? input as Partial<Scenario> : {};
  const { regions: territories, customers, weeklyMultipliers } = scenario;
  if (!Array.isArray(territories) || territories.length !== regions.length ||
    !regions.every(region => territories.some(territory => territory?.name === region)) ||
    territories.some(territory => !territory || !regions.includes(territory.name) || !currencies.includes(territory.currency) ||
      !Number.isInteger(territory.typicalAmount) || territory.typicalAmount < 3000 || territory.typicalAmount > 35000 ||
      !Number.isInteger(territory.weeklyDeals) || territory.weeklyDeals < 2 || territory.weeklyDeals > 5 ||
      !Number.isFinite(territory.expansionShare) || territory.expansionShare < 0.1 || territory.expansionShare > 0.65 ||
      !Array.isArray(territory.reps) || territory.reps.length < 1 || territory.reps.length > 5 ||
      territory.reps.some(rep => !validName(rep?.name, 60) || !marketsByTerritory[territory.name].includes(rep.country)))) {
    throw new Error('The generated scenario needs four valid territories, each with deal activity and a roster.');
  }
  const reps = territories.flatMap(territory => territory.reps.map(rep => ({ ...rep, region: territory.name })));
  const requiredMarkets = ['West:United States', 'West:Mexico', 'Central:United States', 'Central:Canada', 'East:United States', 'International:India'];
  const repMarkets = new Set(reps.map(marketKey));
  const internationalMarkets = new Set(reps.filter(rep => rep.region === 'International').map(rep => rep.country));
  if (!distinctNames(reps.map(rep => rep.name)) ||
    !Object.entries(demoReps).every(([name, region]) =>
      reps.some(rep => rep.name === name && rep.region === region && rep.country === 'United States')) ||
    !requiredMarkets.every(market => repMarkets.has(market)) || internationalMarkets.size < 3 ||
    territories.find(territory => territory.name === 'West')?.currency !== 'USD' ||
    new Set(territories.map(territory => territory.currency)).size < 2) {
    throw new Error('The generated scenario needs the demo reps and local market coverage, including India, and more than one currency.');
  }
  if (!Array.isArray(customers) || customers.length < 20 || customers.length > 40 ||
    customers.some(customer => !validName(customer?.name, 80) || !regions.includes(customer.region) ||
      !repMarkets.has(marketKey(customer)) || !Object.hasOwn(segments, customer.segment)) ||
    ![...repMarkets].every(market => customers.some(customer => marketKey(customer) === market)) ||
    !distinctNames(customers.map(customer => customer.name)) ||
    !regions.every(region => customers.filter(customer => customer.region === region).length >= 4) ||
    !Object.keys(segments).every(segment => customers.some(customer => customer.segment === segment))) {
    throw new Error('The generated scenario needs distinct customers across all territories and customer tiers.');
  }
  if (!Array.isArray(weeklyMultipliers) || weeklyMultipliers.length !== 12 ||
    weeklyMultipliers.some(value => !Number.isFinite(value) || value < 0.6 || value > 1.6) ||
    Math.max(...weeklyMultipliers) - Math.min(...weeklyMultipliers) < 0.35) {
    throw new Error('The generated scenario needs twelve varied weekly sales-volume multipliers.');
  }
  return { reps, scenario: scenario as Scenario };
}

function materialize(scenario: Scenario, now: Date): Transaction[] {
  const digest = createHash('sha256').update(JSON.stringify(scenario)).digest();
  let state = digest.readUInt32LE(0);
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const monday = utcWeekStart(now);
  const rows = [];
  for (const territory of scenario.regions) {
    const accounts = scenario.customers.filter(customer => customer.region === territory.name);
    const rosters = Map.groupBy(territory.reps, rep => rep.country);
    const marketDeals = new Map<string, number>();
    let territoryIndex = 0;
    for (const [week, multiplier] of scenario.weeklyMultipliers.entries()) {
      const start = monday - (11 - week) * weekMs;
      const duration = Math.max(1, Math.min(5 * dayMs, now.getTime() - start));
      const elapsed = week === 11 ? Math.max(0.35, duration / (5 * dayMs)) : 1;
      const count = Math.max(1, Math.round(territory.weeklyDeals * multiplier * elapsed));
      for (let index = 0; index < count; index += 1) {
        const customer = accounts[territoryIndex % accounts.length];
        const expansion = territoryIndex >= accounts.length && next() < territory.expansionShare;
        const favor = segments[customer.segment] * (0.74 + next() * 0.52) * (expansion ? 1.5 : 1);
        const amount = Math.round(territory.typicalAmount * favor / 25) * 25;
        const roster = rosters.get(customer.country);
        if (!roster?.length) throw new Error('The generated sales scenario has an account without a local rep.');
        const marketIndex = marketDeals.get(customer.country) ?? 0;
        const rep = roster[marketIndex % roster.length].name;
        marketDeals.set(customer.country, marketIndex + 1);
        rows.push({
          id: createHash('sha256').update(digest).update(String(rows.length)).digest('hex').slice(0, 32),
          customer: customer.name, amountCents: amount * 100, currency: territory.currency,
          region: territory.name, country: customer.country, rep,
          date: new Date(start + Math.floor(next() * duration)).toISOString(),
        });
        territoryIndex += 1;
      }
    }
  }
  return rows;
}

export async function createSeed(model: Model | null | undefined, now: Date) {
  if (!model) throw new Error('This database needs sales history. Set OPENAI_API_KEY or configure a model provider before starting it.');
  const proposal = await model({
    schemaName: 'sales_scenario',
    schema: scenarioSchema,
    timeoutMs: 60000,
    maxTokens: 4500,
    instructions: [
      'Invent a small fictional B2B SaaS sales scenario. Return parameters for generating history, without individual transactions.',
      'Use four territories, with unique names from the input. Each territory needs a currency, typical deal size from 3000 to 35000, and 2 to 5 deals per week.',
      'Give each territory a distinct commercial profile. Vary typical amounts, weekly deal counts, and the expansion share (0.10 to 0.65) for repeat purchases.',
      'For example, a territory can close a few larger enterprise rollouts while another sells many smaller plans. Use USD in West and at least two currencies overall.',
      'Give each rep a distinct fictional full name plausible for their assigned market. Use local naming conventions, such as Aditi Kulkarni or Arjun Iyer for India. Reserve the first names John and Sarah for the three required demo reps.',
      'Use at most five reps per territory. In West, include US-based John Smith and Sarah Chen plus a Mexico-based rep. In East, include US-based John Doe. Give Central a US-based and Canada-based rep. In International, include an India-based rep and reps in at least two other countries from the provided list.',
      'Invent 24 distinct company names in different industries and assign each a country and territory covered by a local rep. Give each rep market at least one customer, each territory at least four customers, and vary the local mix of Enterprise, Growth, and SMB.',
      'Return twelve weekly volume multipliers ordered oldest to newest, ranging from 0.6 to 1.6 with a spread of at least 0.35. Include a quieter stretch and a believable sales push.',
    ].join(' '),
    input: { regions, currencies, marketsByTerritory },
  });
  const { reps, scenario } = validateScenario(proposal);
  return { reps, rows: materialize(scenario, now), source: 'live-model' };
}
