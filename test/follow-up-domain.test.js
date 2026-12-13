import assert from 'node:assert/strict';
import test from 'node:test';
import { makeExploration, runExploration, validateExploration } from '../server/exploration.ts';
import { createAgent } from '../server/agent.ts';
import { openStore } from '../test-support/database.js';
import { body, figure, followUpNow, followUpSeed } from '../test-support/follow-up-cases.js';

const now = new Date(followUpNow);
const openFixture = async t => {
  const store = await openStore(':memory:');
  await store.seed(followUpSeed());
  t.after(() => store.close());
  return store;
};

test('agent evaluation separates disqualification from being outranked', async t => {
  const store = await openFixture(t);
  const plan = makeExploration([2500000, 1000000].map(minCents => ({
    from: '2026-11-01', until: '2026-12-01', terms: [{ field: 'region', operator: 'in', values: ['East'] }],
    groupBy: ['rep'], metrics: ['revenue'], sortBy: 'revenue', limit: 3, amountBasis: 'usd', minCents,
  })));
  plan.calculations = [{ operation: 'group_membership', left: { query: 0, row: null, metric: 'revenue' },
    right: { query: 1, row: null, metric: 'revenue' } }];
  assert.equal(validateExploration(plan, { region: ['East'], currency: [] }), true);
  const reply = await runExploration(store, plan, now, () => {});
  assert.match(reply.markdown, /\| Alex Vale \| USD 57,000\.00 \| No qualifying deals\./);
  assert.match(reply.markdown, /\| Devon Hayes \| USD 44,000\.00 \| Outranked\. Now ranked 4 with USD 25,000\.00\./);
});

test('agent evaluation names the remaining groups before showing their figures', async t => {
  const store = await openFixture(t);
  const plan = makeExploration([{
    from: '2026-11-01', until: '2026-12-01', groupBy: ['rep'], sortBy: 'revenue',
    terms: [{ field: 'region', operator: 'in', values: ['East'] }, { field: 'rep', operator: 'exclude', values: ['Alex Vale'] }],
  }]);
  plan.summarize = true;
  const reply = await runExploration(store, plan, now, () => {}, 'what are the other 4');
  assert.match(reply.markdown, /^The other 4 are Casey Rowe, Devon Hayes, Finley Chan, and Morgan Reed\.\n\n/);
  assert.match(reply.markdown, /\| Finley Chan \| USD 34,000\.00 \|/);
  assert.equal(reply.interpretation, undefined);
  const analysis = await runExploration(store, plan, now, () => {}, 'what are the other 4 and why did they rank lower');
  assert.doesNotMatch(analysis.markdown, /^The other 4 are/);
  plan.queries[0].limit = 2;
  assert.match((await runExploration(store, plan, now, () => {}, 'who are the rest')).markdown, /^The next 2 are Casey Rowe and Devon Hayes\./);
});

test('agent evaluation reports a zero count when all groups miss the minimum sample', async t => {
  const store = await openFixture(t);
  const plan = makeExploration([{
    from: '2026-11-01', until: '2026-12-01', groupBy: ['customer'], minDeals: 2, metrics: ['count'],
    terms: [{ field: 'region', operator: 'in', values: ['West'] }],
  }]);
  assert.match((await runExploration(store, plan, now, () => {})).markdown, /0 of 3 customer groups met the minimum of 2 matching deals/);
});

test('agent evaluation refreshes the same query while keeping the original quoted figure', async t => {
  const store = await openFixture(t);
  const agent = createAgent({ store, clock: () => now });
  const scope = 'quoted-result-eval';
  figure(await agent.ask(scope, 'What was total revenue in West in November 2026 in USD equivalents?'), 67000);
  const [{ row, revision }] = (await store.workspaceSales()).filter(({ row }) => row.customer === 'Highland Systems' && row.amountCents === 3000000);
  const plan = await store.proposeSandboxChange(scope, '', { id: 'verified-edit', before: row, after: { ...row, amountCents: 3400000 }, revision, workspace: true });
  assert.equal((await store.settleSandboxChange(scope, '', plan.id, true, now)).status, 'applied');
  const reply = await agent.ask(scope, 'What did you quote me before I fixed it, and what is it now?');
  assert.match(body(reply), /Previously Reported[\s\S]*67,000\.00[\s\S]*Current Results[\s\S]*71,000\.00/);
});
