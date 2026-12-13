import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const comprehensivePrompt = `Give me a comprehensive assessment of our sales performance over the past 30 days compared to the preceding 30 days.

Identify which regions and sales representatives contributed most to revenue growth or decline, and determine whether changes were primarily driven by transaction volume or average deal size.

Identify any unusually large transactions that may be distorting the results, and assess whether we're becoming overly dependent on a small number of customers.

Highlight the three most important findings, support each with actual numbers, and recommend what I should investigate further.

Use your judgment when selecting metrics and making reasonable assumptions. Explain any important assumptions or limitations rather than asking me to clarify unless absolutely necessary.`;

export const compositionPrompts = [
  {
    "id": "native-currencies-populated",
    "prompt": "For November 2026, compare CAD and GBP deals. For each currency, give the deal count, median deal value, and the share of that currency’s revenue earned from its single biggest customer. Name the biggest customer in each currency. Keep amounts in their recorded currencies and compare the percentages to say which was more concentrated."
  },
  {
    "id": "large-deal-rep-rankings",
    "prompt": "Rank sales reps by the dollar change in revenue from October to November 2026, counting only deals worth at least USD 20,000 after conversion. Include a rep only if they had at least three qualifying deals in each month. Show both monthly totals and the dollar change. Then take away the deal-size cutoff, keep the three-deal minimum in each month, and tell me if the leader changes."
  },
  {
    "id": "returning-customer-cohort",
    "prompt": "Did returning customers account for most of our November 2026 revenue? A customer is returning if they had any recorded deal before November 1, even in a different region or with another rep. Give the USD-equivalent November revenue from returning and first-time customers, then tell me which region had the highest returning-customer share of its November revenue."
  },
  {
    "id": "utc-median-by-region",
    "prompt": "For November 2026, compare deals closed before noon UTC with deals closed at or after noon UTC, separately for West and International. Give the count, total revenue and median deal size for all four groups in USD equivalents. In each region, which side of noon had the larger median and how much larger was it?"
  },
  {
    "id": "largest-deal-sensitivity",
    "prompt": "How much did sales revenue change from October to November 2026? Then recalculate after removing exactly the single largest USD-equivalent deal from each month. Name both deals by customer and amount and tell me whether removing them changes the direction of growth."
  },
  {
    "id": "percentile-comparison",
    "prompt": "Compare West and Central in November 2026 in USD equivalents. For each region give the deal count, median deal size, and 90th-percentile deal size. Show the dollar gap between the two medians and between the two 90th percentiles, and make clear which region is ahead on each."
  },
  {
    "id": "west-customer-concentration-and-repeat",
    "prompt": "In November 2026, how much of West’s total revenue came from its two biggest customers combined? Give their names and revenue, their combined share of all West revenue, the total number of West deals, and how many West customers bought more than once that month. Use USD equivalents."
  }
];

const fixture = [
  ['West', 'USD', 'Morgan Reed', [
    [50000, 'Anchor Retail'], [24000, 'Harbor Fabrication'], [23000, 'Anchor Retail'],
  ], [
    [33000, 'Anchor Retail'], [24000, 'Boreal Freight'], [21000, 'Anchor Retail'],
    [10000, 'Boreal Freight'], [4000, 'Harbor Fabrication'],
  ]],
  ['International', 'GBP', 'Avery Lane', [
    [20000, 'Pine Market'], [18000, 'Pine Market'], [16000, 'Cedar Services'], [7000, 'Cedar Services'],
  ], [
    [30000, 'Harbor Fabrication'], [25000, 'Pine Market'], [17000, 'Cedar Services'], [5000, 'Harbor Fabrication'],
  ]],
  ['Central', 'CAD', 'Quinn Cruz', [
    [50000, 'Juniper Tools'], [40000, 'Juniper Tools'], [30000, 'Delta Works'],
  ], [
    [49000, 'Juniper Tools'], [44000, 'Juniper Tools'], [28000, 'Delta Works'],
    [20000, 'First Meridian'], [19000, 'First Meridian'], [2000, 'New Ridge'],
  ]],
];
const month = ['2026-10', '2026-11'];
const closingHours = ['09', '12', '11', '16', '08', '19'];

export function compositionSeed() {
  const reps = fixture.map(([region, , name]) => ({ region, name }));
  const rows = fixture.flatMap(([region, currency, rep, ...periods]) => periods.flatMap((entries, period) =>
    entries.map(([amount, customer], i) => ({
      id: randomUUID(), region, currency, rep, customer, amountCents: amount * 100,
      date: month[period] + '-0' + (i + 1) + 'T' + closingHours[i] + ':00:00.000Z',
    }))));
  return { reps, rows, source: 'composition-evaluation' };
}

const exchangeRates = { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.74 };
const converted = row => Math.round(row.amountCents * exchangeRates[row.currency]);
const native = row => row.amountCents;
const sum = (rows, measure = converted) => rows.reduce((total, row) => total + measure(row), 0);
const quantile = (rows, fraction, measure = converted) => {
  const sorted = rows.map(measure).sort((a, b) => a - b);
  const index = (sorted.length - 1) * fraction;
  return sorted[Math.floor(index)] * (1 - (index % 1)) + sorted[Math.ceil(index)] * (index % 1);
};
const percent = value => new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 }).format(value);
const amount = (value, currency = 'USD') => new Intl.NumberFormat('en-US', {
  style: 'currency', currency, currencyDisplay: 'code',
}).format(value / 100).replaceAll('\u00a0', ' ');
const topCustomers = (rows, measure = converted) => [...Map.groupBy(rows, row => row.customer)]
  .map(([name, deals]) => ({ name, revenue: sum(deals, measure) })).sort((a, b) => b.revenue - a.revenue);
const period = (rows, index) => rows.filter(row => row.date.startsWith(month[index]));
const comparison = (a, b) => [
  ...new Set([...a, ...b].map(row => row.rep)),
].map(rep => {
  const before = a.filter(row => row.rep === rep);
  const after = b.filter(row => row.rep === rep);
  return { rep, before, after, delta: sum(after) - sum(before) };
}).filter(({ before, after }) => before.length >= 3 && after.length >= 3).sort((a, b) => b.delta - a.delta);
const largest = rows => [...rows].sort((a, b) => converted(b) - converted(a))[0];

export function verifyComposition(id, reply, transactions, { factsOnly = false } = {}) {
  if (!factsOnly) {
    assert.equal(reply.kind, 'note', reply.message);
    assert.equal(reply.trace?.route, 'Sales exploration', reply.message);
  }
  const normalize = text => String(text).replaceAll('−', '-').replace(/\b(?:USD|GBP|CAD)\s*[$£]/g, unit => unit.slice(0, 3) + ' ')
    .replace(/CA\$\s*/g, 'CAD ').replace(/(?<![A-Z])\$\s*/g, 'USD ').replace(/£\s*/g, 'GBP ')
    .replace(/\b([A-Z]{3})[ \u00a0]+/g, '$1 ');
  const body = factsOnly ? normalize(reply.markdown ?? reply.message ?? '') : reply.markdown;
  assert.ok(body, 'Expected computed results.');
  const has = (value, inText = body) => assert.ok(inText.includes(String(value)), 'Missing ' + value);
  const rows = factsOnly ? body.split('\n') : body.split('\n').filter(line => line.startsWith('| ')).map(line => line.slice(2, -2).split(' | '));
  const hasRow = (description, ...values) => assert.ok(rows.some(row => values.every(value => {
    if (!factsOnly) return row.includes(String(value));
    if (typeof value === 'number') return row.match(/\b[0-9][0-9,.]*\b/g)?.includes(String(value));
    return row.includes(String(value).replace(/^\+/, ''));
  })), description);
  const [oct, nov] = [period(transactions, 0), period(transactions, 1)];
  switch (id) {
    case 'native-currencies-populated': {
      if (!factsOnly) {
        assert.match(reply.message, /[.!?][”’"]?$/, 'The takeaway should end with a complete sentence.');
        assert.doesNotMatch(reply.message, /^(?:[-*#]|\|) /m, 'The takeaway should be prose.');
      }
      const shares = ['CAD', 'GBP'].map(currency => {
        const rows = nov.filter(row => row.currency === currency);
        const [top] = topCustomers(rows, native);
        const share = top.revenue / sum(rows, native);
        hasRow(`Wrong native-currency row for ${currency}.`, currency, rows.length, amount(quantile(rows, 0.5, native), currency), top.name, percent(share));
        return { currency, share };
      });
      const [winner] = shares.sort((a, b) => b.share - a.share);
      assert.ok([reply.message, ...body.split('\n')].some(line => line.includes(winner.currency) &&
        /more concentrated|more concentration|higher (?:share|concentration)|highest (?:comparable )?share/i.test(line)),
      'Missing the more concentrated currency.');
      break;
    }
    case 'large-deal-rep-rankings': {
      const bounds = [2_000_000, 0];
      for (const minimum of bounds) {
        const ranking = comparison(oct.filter(row => converted(row) >= minimum), nov.filter(row => converted(row) >= minimum));
        for (const rep of ranking) {
          hasRow('Wrong or missing ranked change for ' + rep.rep, rep.rep, amount(sum(rep.before)), amount(sum(rep.after)),
            (rep.delta > 0 ? '+' : '') + amount(rep.delta), ...(factsOnly ? [] : [`${rep.before.length} → ${rep.after.length}`]));
        }
        has(ranking[0].rep, factsOnly ? body : reply.message);
      }
      break;
    }
    case 'returning-customer-cohort': {
      const seen = new Set(transactions.filter(row => row.date < '2026-11-01').map(row => row.customer.toLowerCase()));
      const old = nov.filter(row => seen.has(row.customer.toLowerCase()));
      const fresh = nov.filter(row => !seen.has(row.customer.toLowerCase()));
      has(amount(sum(old)));
      has(amount(sum(fresh)));
      const regions = [...Map.groupBy(nov, row => row.region)].map(([region, rows]) => ({
        region, share: sum(old.filter(row => row.region === region)) / sum(rows),
      })).sort((a, b) => b.share - a.share);
      if (!factsOnly) for (const { region, share } of regions) {
        assert.ok(body.split('\n').some(line => line.includes(region) && line.includes(percent(share))), 'Missing regional share for ' + region);
      }
      assert.match(reply.message, /returning/i);
      const leaders = regions.filter(region => region.share === regions[0].share);
      assert.ok([reply.message, ...body.split('\n').filter(line => (factsOnly ? /highest (?:returning.customer )?share|led|highest returning.customer/i : /highest share/i).test(line))].some(line =>
        leaders.every(region => line.includes(region.region)) ||
        (leaders.length === regions.length && /every region|all regions|all four regions/i.test(line))),
      'Missing or incorrect highest-share region.');
      break;
    }
    case 'utc-median-by-region': {
      for (const region of ['West', 'International']) {
        const early = nov.filter(row => row.region === region && Number(row.date.slice(11, 13)) < 12);
        const late = nov.filter(row => row.region === region && Number(row.date.slice(11, 13)) >= 12);
        for (const rows of [early, late]) {
          hasRow('Missing UTC cohort for ' + region, rows.length, amount(sum(rows)), amount(quantile(rows, 0.5)));
        }
        has(amount(Math.abs(quantile(early, 0.5) - quantile(late, 0.5))));
      }
      assert.match(body, /higher|larger/i);
      break;
    }
    case 'largest-deal-sensitivity': {
      const removed = [largest(oct), largest(nov)];
      for (const row of removed) { has(row.customer); has(amount(converted(row))); }
      const original = sum(nov) - sum(oct);
      const adjusted = original - converted(removed[1]) + converted(removed[0]);
      has(amount(original));
      has(amount(adjusted));
      assert.match(factsOnly ? body : reply.message, /still|remains|direction|stayed|both/i);
      break;
    }
    case 'percentile-comparison': {
      const regions = ['West', 'Central'].map(region => nov.filter(row => row.region === region));
      for (const rows of regions) {
        hasRow('Missing deal count and percentiles in one row.', rows.length, amount(quantile(rows, 0.5)), amount(quantile(rows, 0.9)));
      }
      for (const fraction of [0.5, 0.9]) {
        has(amount(Math.abs(quantile(regions[0], fraction) - quantile(regions[1], fraction))));
      }
      assert.match(body, /higher|ahead|larger|above|leads|led|exceeds/i);
      break;
    }
    case 'west-customer-concentration-and-repeat': {
      const rows = nov.filter(row => row.region === 'West');
      const top = topCustomers(rows).slice(0, 2);
      for (const customer of top) { has(customer.name); has(amount(customer.revenue)); }
      has(percent(top.reduce((total, customer) => total + customer.revenue, 0) / sum(rows)));
      const repeats = [...Map.groupBy(rows, row => row.customer).values()].filter(deals => deals.length > 1).length;
      if (!factsOnly) hasRow('Missing West deal and repeat customer counts.', rows.length, repeats);
      else {
        const counts = body.replace(/\*|_/g, '');
        const dealsText = new RegExp(`\\b${rows.length} (?:closed |recorded |total )?(?:deals|transactions)\\b|(?:deal count|total deals|deals)\\s*[:|]\\s*${rows.length}\\b`, 'i');
        const repeatsText = new RegExp(`\\b${repeats} (?:customers|clients|buyers) (?:bought|purchased) more than once|\\b${repeats} repeat (?:customers|clients|buyers)|repeat (?:customers|clients|buyers)\\s*[:|]\\s*${repeats}\\b`, 'i');
        try {
          assert.match(counts, dealsText);
          assert.match(counts, repeatsText);
        } catch {
          hasRow('Missing West deal and repeat customer counts.', rows.length, repeats);
        }
      }
      break;
    }
    default: throw new Error('Unknown composition regression ' + id);
  }
}
