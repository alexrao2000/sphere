import { createHash } from 'node:crypto';
import { currencies, dayMs, regions } from './sales.js';

const demoReps = { 'John Smith': 'West', 'John Doe': 'East', 'Sarah Chen': 'West' };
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
          reps: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    customers: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'region', 'segment'],
        properties: {
          name: { type: 'string' },
          region: { type: 'string', enum: regions },
          segment: { type: 'string', enum: Object.keys(segments) },
        },
      },
    },
    weeklyMultipliers: { type: 'array', items: { type: 'number' } },
  },
};

function validName(value, limit) {
  return typeof value === 'string' && value.trim() === value && value.length >= 2 && value.length <= limit &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function distinctNames(values) {
  return new Set(values.map(value => value.toLowerCase())).size === values.length;
}

function validateScenario(scenario) {
  const { regions: territories, customers, weeklyMultipliers } = scenario ?? {};
  if (!Array.isArray(territories) || territories.length !== regions.length ||
    !regions.every(region => territories.some(territory => territory?.name === region)) ||
    territories.some(territory => !currencies.includes(territory.currency) ||
      !Number.isInteger(territory.typicalAmount) || territory.typicalAmount < 3000 || territory.typicalAmount > 35000 ||
      !Number.isInteger(territory.weeklyDeals) || territory.weeklyDeals < 2 || territory.weeklyDeals > 5 ||
      !Number.isFinite(territory.expansionShare) || territory.expansionShare < 0.1 || territory.expansionShare > 0.65 ||
      !Array.isArray(territory.reps) || territory.reps.length < 1 || territory.reps.length > 3 ||
      territory.reps.some(rep => !validName(rep, 60)))) {
    throw new Error('The generated scenario needs four valid territories, each with deal activity and a roster.');
  }
  const reps = territories.flatMap(territory => territory.reps.map(name => ({ name, region: territory.name })));
  if (reps.length !== 6 || !distinctNames(reps.map(rep => rep.name)) ||
    !Object.entries(demoReps).every(([name, region]) => reps.some(rep => rep.name === name && rep.region === region)) ||
    territories.find(territory => territory.name === 'West').currency !== 'USD' ||
    new Set(territories.map(territory => territory.currency)).size < 2) {
    throw new Error('The generated scenario needs six distinct reps, the demo roster, and more than one currency.');
  }
  if (!Array.isArray(customers) || customers.length < 20 || customers.length > 40 ||
    customers.some(customer => !validName(customer?.name, 80) || !regions.includes(customer.region) ||
      !Object.hasOwn(segments, customer.segment)) ||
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
  return reps;
}

function materialize(scenario, reps, now) {
  const digest = createHash('sha256').update(JSON.stringify(scenario)).digest();
  let state = digest.readUInt32LE(0);
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const rows = [];
  for (const territory of scenario.regions) {
    const accounts = scenario.customers.filter(customer => customer.region === territory.name);
    const neighbors = reps.filter(rep => rep.region !== territory.name).map(rep => rep.name);
    let territoryIndex = 0;
    for (const [week, multiplier] of scenario.weeklyMultipliers.entries()) {
      const start = monday.getTime() - (11 - week) * 7 * dayMs;
      const duration = Math.max(1, Math.min(5 * dayMs, now.getTime() - start));
      const elapsed = week === 11 ? Math.max(0.35, duration / (5 * dayMs)) : 1;
      const count = Math.max(1, Math.round(territory.weeklyDeals * multiplier * elapsed));
      for (let index = 0; index < count; index += 1) {
        const customer = accounts[territoryIndex % accounts.length];
        const expansion = territoryIndex >= accounts.length && next() < territory.expansionShare;
        const favor = segments[customer.segment] * (0.74 + next() * 0.52) * (expansion ? 1.5 : 1);
        const amount = Math.round(territory.typicalAmount * favor / 25) * 25;
        const rep = territoryIndex % 9 === 8
          ? neighbors[Math.floor(territoryIndex / 9) % neighbors.length]
          : territory.reps[territoryIndex % territory.reps.length];
        rows.push({
          id: createHash('sha256').update(digest).update(String(rows.length)).digest('hex').slice(0, 32),
          customer: customer.name, amountCents: amount * 100, currency: territory.currency,
          region: territory.name, rep,
          date: new Date(start + Math.floor(next() * duration)).toISOString(),
        });
        territoryIndex += 1;
      }
    }
  }
  return rows;
}

export async function createSeed(model, now) {
  if (!model) throw new Error('This database needs sales history. Set OPENAI_API_KEY or configure a model provider before starting it.');
  const scenario = await model({
    schemaName: 'sales_scenario',
    schema: scenarioSchema,
    timeoutMs: 60000,
    maxTokens: 3000,
    instructions: [
      'Invent a small fictional B2B SaaS sales scenario. Return parameters for generating history, without individual transactions.',
      'Use four territories, with unique names from the input. Each territory needs a currency, typical deal size from 3000 to 35000, and 2 to 5 deals per week.',
      'Give each territory a distinct commercial profile. Vary typical amounts, weekly deal counts, and the expansion share (0.10 to 0.65) for repeat purchases.',
      'For example, a territory can close a few larger enterprise rollouts while another sells many smaller plans. Use USD in West and at least two currencies overall.',
      'Use six distinct sales reps. Include exactly John Smith and Sarah Chen in West and John Doe in East. Use one or more reps in every territory.',
      'Invent 24 distinct, memorable company names in different industries. Give every territory at least four customers and vary the local mix of Enterprise, Growth, and SMB.',
      'Return twelve weekly volume multipliers ordered oldest to newest, ranging from 0.6 to 1.6 with a spread of at least 0.35. Include a quieter stretch and a believable sales push.',
    ].join(' '),
    input: { regions, currencies },
  });
  const reps = validateScenario(scenario);
  return { reps, rows: materialize(scenario, reps, now), source: 'live-model' };
}
