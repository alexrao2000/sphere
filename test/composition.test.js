import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { isChatDiagram } from '../shared/chat-visual.ts';
import { createAgent } from '../server/agent.ts';
import { followUpContext, storedResultContext } from '../server/chat-follow-up.ts';
import { makeExploration, runExploration, validateExploration } from '../server/exploration.ts';
import { localIntent, modelIntent, resolveNames, vocabulary } from '../server/sales-intent.ts';
import { noTelemetry } from '../server/telemetry/index.ts';
import { openStore } from '../test-support/database.js';
import { compositionSeed } from '../test-support/composition-cases.js';

const now = new Date('2026-12-10T18:00:00Z');
const october = { from: '2026-10-01', until: '2026-11-01' };
const november = { from: october.until, until: '2026-12-01' };
const term = (field, ...values) => ({ field, operator: 'in', values });
const ref = (query, metric = 'revenue', row = null) => ({ query, metric, row });
const openFixture = async t => {
  const store = await openStore(':memory:');
  await store.seed(compositionSeed());
  t.after(() => store.close());
  return store;
};

test('agent evaluation composes named groups, native currencies, and comparable revenue shares', async t => {
  const store = await openFixture(t);
  const plan = makeExploration(['CAD', 'GBP'].map(currency => ({
    ...november, terms: [term('currency', currency)], unit: 'native',
    groupBy: ['customer'], metrics: ['count', 'revenue', 'median'], sortBy: 'revenue', limit: 1,
  })));
  plan.calculations = plan.queries.map((_, i) => ({
    operation: 'share', left: ref(i, 'revenue', i ? 0 : 'shown'), right: ref(i),
  }));
  const catalog = { currency: ['CAD', 'GBP'], customer: (await store.catalog()).customers };
  assert.equal(validateExploration(plan, catalog), true);
  const { markdown, trace } = await runExploration(store, plan, now, () => {});
  assert.match(markdown, /\| CAD \| 6 \| CAD 162,000\.00 \| CAD 24,000\.00 \| Juniper Tools \| CAD 93,000\.00 \| 57\.41% \|/);
  assert.match(markdown, /\| GBP \| 4 \| GBP 77,000\.00 \| GBP 21,000\.00 \| Harbor Fabrication \| GBP 35,000\.00 \| 45\.45% \|/);
  assert.match(markdown, /CAD had the highest share/);
  assert.match(markdown, /### Revenue by Customer \(CAD\)/);
  assert.match(markdown, /### Revenue by Customer \(GBP\)/);
  assert.match(markdown, /Juniper Tools \| 2 \| CAD 93,000\.00/);
  assert.deepEqual(trace.steps.map(step => step.split(' for ')[0]), [
    'Looked up 6 matching deals', 'Looked up 4 matching deals',
    'Calculated the top customer’s share of revenue', 'Calculated the top customer’s share of revenue',
    'Compared the shares across the groups.',
  ]);
  assert.equal([...markdown.matchAll(/\]\(\/\?view=transactions&currency=/g)].length, 2);
  plan.queries.push({ ...plan.queries[0], groupBy: [], metrics: ['revenue'], sortBy: null, limit: null });
  plan.calculations[0].right = ref(2);
  assert.match((await runExploration(store, plan, now, () => {})).markdown, /\| Juniper Tools \| CAD 93,000\.00 \| 57\.41% \|/);
  plan.calculations.push({ operation: 'difference', left: ref(0), right: ref(1) });
  assert.equal(validateExploration(plan, catalog), false);
  plan.calculations = [{ operation: 'difference', left: ref(0, 'revenue', 'Juniper Tools'), right: ref(0, 'revenue', 'Delta Works') }];
  assert.equal(validateExploration(plan, catalog), true);
  assert.match((await runExploration(store, plan, now, () => {})).markdown, /Juniper Tools.*CAD 65,000\.00.*higher than.*Delta Works/);
});

test('agent evaluation builds charts from measured values and rejects incompatible chart inputs', async t => {
  const store = await openFixture(t);
  const ranked = makeExploration([{ ...november, unit: 'native', terms: [term('currency', 'CAD')],
    groupBy: ['customer'], sortBy: 'revenue', limit: 1 }]);
  ranked.visual = { kind: 'bar', query: 0, metric: 'revenue' };
  const catalog = { currency: ['CAD', 'GBP'], customer: (await store.catalog()).customers };
  assert.equal(validateExploration(ranked, catalog), true);
  const reply = await runExploration(store, ranked, now, () => {});
  assert.deepEqual(reply.visual.points, [{ label: 'Juniper Tools', value: 9_300_000 }]);
  assert.equal(reply.visual.currency, 'CAD');
  assert.equal(reply.visual.truncated, true);
  ranked.visual.kind = 'line';
  assert.equal(validateExploration(ranked, catalog), false);

  const tabular = makeExploration([{ ...november, groupBy: ['customer'], sortBy: 'revenue', metrics: ['revenue'] }]);
  assert.ok((await runExploration(store, tabular, now, () => {})).visual);
  tabular.visual = false;
  assert.equal(validateExploration(tabular, catalog), true);
  const table = await runExploration(store, tabular, now, () => {});
  assert.equal(table.visual, undefined);
  assert.match(table.markdown, /\|[^\n]+\|/);

  const compared = makeExploration(['CAD', 'GBP'].map(currency => ({ ...november, unit: 'native', terms: [term('currency', currency)] })));
  compared.visual = { kind: 'bar', query: null, metric: 'revenue' };
  assert.equal(validateExploration(compared, catalog), false);
});

test('agent evaluation describes concentration with one readable scope and both underlying amounts', async t => {
  const store = await openFixture(t);
  const west = { ...november, terms: [term('region', 'West')] };
  const plan = makeExploration([{ ...west, groupBy: ['customer'], sortBy: 'revenue', limit: 2 }]);
  plan.calculations = [{ operation: 'share', left: ref(0, 'revenue', 'shown'), right: ref(0) }];
  const { markdown } = await runExploration(store, plan, now, () => {});
  assert.match(markdown, /In November 2026, the top 2 customers accounted for \*\*95\.65%\*\* of West’s revenue\. That’s USD 88,000\.00 out of USD 92,000\.00\./);
  assert.doesNotMatch(markdown, /from 2026-11-01|before 2026-12-01/);
  assert.match(markdown, /from=2026-11-01[^)]*&until=2026-12-01/);

  plan.queries[0].ascending = true;
  assert.match((await runExploration(store, plan, now, () => {})).markdown, /the 2 customers shown accounted for \*\*41\.3%\*\*/);

  const acrossRegions = makeExploration([west, { ...november, terms: [term('region', 'Central')] }]);
  acrossRegions.calculations = [{ operation: 'ratio', left: ref(0), right: ref(1) }];
  assert.match((await runExploration(store, acrossRegions, now, () => {})).markdown,
    /In November 2026, the ratio for revenue \(region West\) compared with revenue \(region Central\) was \*\*0\.77×\*\*\./);
});

test('agent evaluation plans a follow-up from the groups displayed in the last sales result', async t => {
  const store = await openFixture(t);
  const scope = randomUUID(), conversationId = randomUUID(), turnId = randomUUID();
  const turnScope = `${scope}:${conversationId}`;
  const west = { ...november, terms: [term('region', 'West')], groupBy: ['customer'], sortBy: 'revenue' };
  const previous = makeExploration([{ ...west, limit: 2 }]);
  const firstQuestion = 'Show the two largest West customers by November revenue.';
  const firstReply = { ...await runExploration(store, previous, now, () => {}), turnId };
  const followUp = 'Who are the other groups?';
  const clarification = { kind: 'clarify', message: 'Which customers should I exclude?' };
  const entries = [{ kind: 'user', message: firstQuestion }, firstReply, { kind: 'user', message: followUp }, clarification];
  const requests = [];
  const agent = createAgent({ store, clock: () => now, model: async ({ schemaName, input }) => {
    if (schemaName === 'memory_review') return { lookup: null, selected: [], changes: [], response: 'continue' };
    if (schemaName === 'memory_learn_binding') return { remember: true };
    if (schemaName === 'conversation_reply') {
      const answer = (input.previousResult ?? input.previous)?.answer;
      return answer?.includes('Anchor Retail') ? { status: 'sales_query', message: null }
        : { status: 'needs_context', message: clarification.message };
    }
    requests.push(input);
    const terms = [...west.terms, { ...term('customer', 'Anchor Retail', 'Boreal Freight'), operator: 'exclude' }];
    return { action: 'explore', exploration: makeExploration([{ ...west, terms }]) };
  } });

  for (const recent of [followUpContext(firstQuestion, firstReply), followUpContext(followUp, { ...clarification, trace: {} })]) {
    await store.saveResolution(turnScope, { id: turnId, exploration: previous, filters: {}, bindings: {} });
    await store.rememberReply(turnScope, recent);
    const result = await agent.ask(scope, followUp, undefined, conversationId, [], undefined, undefined,
      id => storedResultContext(entries, id));
    assert.equal(result.trace.route, 'Sales exploration');
    assert.match(result.markdown, /^The other one is Harbor Fabrication\./);
    assert.match(result.markdown, /\| Harbor Fabrication \| USD 4,000\.00 \|/);
  }
  assert.equal(requests.length, 1);
  const [input] = requests;
  assert.equal(input.previousResult.question, firstQuestion);
  assert.match(input.previousResult.answer, /Anchor Retail[\s\S]*Boreal Freight/);
  assert.deepEqual(input.previousExploration.queries, previous.queries);
});

test('agent evaluation validates diagram links without dropping saved linear diagrams', () => {
  const node = id => ({ id, label: id, detail: null });
  const flow = { title: 'Review', rows: [[node('review')], [node('approve'), node('decline')]],
    links: [{ from: 'review', to: 'approve', both: false }, { from: 'review', to: 'decline', both: false }] };
  assert.equal(isChatDiagram(flow), true);
  assert.equal(isChatDiagram({ title: 'Review', steps: ['Review the change', 'Confirm the change'] }), true);
  assert.equal(isChatDiagram({ ...flow, links: [flow.links[0]] }), false);
  const invalid = [
    { from: 'decline', to: 'review', both: false },
    { from: 'review', to: 'missing', both: false },
    { from: 'review', to: 'approve', both: true },
  ];
  for (const link of invalid) assert.equal(isChatDiagram({ ...flow, links: [...flow.links, link] }), false);
});

test('agent evaluation diagrams a saved explanation after a failed reply, or asks for the subject', async t => {
  const store = await openFixture(t);
  const subject = 'How do you flag unusually large deals?';
  const request = 'Could you draw a diagram?';
  const explanation = { kind: 'note', markdown: 'Use the interquartile range to set the upper cutoff.',
    trace: { route: 'Conversation follow-up' } };
  const diagram = { title: 'Flagging Unusually Large Deals', steps: [
    'Find the lower and upper quartiles.', 'Multiply their difference by 1.5.',
    'Add that amount to the upper quartile to get the cutoff.',
  ] };
  const failure = { kind: 'clarify', trace: { route: 'Model interpretation' }, message: 'Try naming the groups or period.' };
  const entries = [{ kind: 'user', message: subject }, explanation, { kind: 'user', message: request }, failure];
  const requests = [];
  const agent = createAgent({ store, clock: () => now, model: async ({ schemaName, input }) => {
    if (schemaName === 'memory_review') return { lookup: null, selected: [], changes: [], response: 'continue' };
    if (schemaName === 'memory_learn_binding') return { remember: true };
    requests.push({ schemaName, input });
    if (input.previous?.question === subject || input.query === 'How the outlier cutoff is calculated') {
      return { status: 'answer', message: 'Here is how the cutoff works.', diagram };
    }
    return { status: 'needs_context', message: 'What would you like the diagram to show?' };
  } });

  const scope = randomUUID(), conversationId = randomUUID();
  await store.rememberReply(`${scope}:${conversationId}`, followUpContext(request, failure));
  const retry = await agent.ask(scope, request, undefined, conversationId, [], undefined, undefined,
    id => storedResultContext(entries, id));
  assert.deepEqual(retry.diagram, diagram);
  assert.match(requests[0].input.previous.answer, /interquartile range/);

  const newScope = randomUUID();
  const clarification = await agent.ask(newScope, request);
  assert.equal(clarification.reasonCode, 'needs_context');
  assert.match(clarification.message, /diagram to show\?$/);
  const completed = await agent.ask(newScope, 'How the outlier cutoff is calculated');
  assert.equal(requests[2].input.previous.answer, clarification.message);
  assert.deepEqual(completed.diagram, diagram);
  assert.deepEqual(requests.map(item => item.schemaName), Array(3).fill('conversation_reply'));
});

test('agent evaluation reads prior buyers across scopes and trims individual deals by converted size', async t => {
  const store = await openFixture(t);
  const lexicon = vocabulary(await store.catalog(), []);
  assert.equal(resolveNames('What did first-time customers spend?', lexicon.groups).matches.length, 0);
  assert.equal(resolveNames('What did First Meridian spend?', lexicon.groups).matches[0].choices[0], 'First Meridian');
  const plan = makeExploration([
    { ...november, terms: [term('region', 'International')], customerHistory: { before: november.from, status: 'returning' } },
    { ...november, terms: [term('region', 'Central')], customerHistory: { before: november.from, status: 'first-time' } },
    { ...november, unit: 'usd', dropLargest: 1 },
    { ...november, unit: 'usd' },
  ]);
  plan.calculations = [{ operation: 'difference', left: ref(3), right: ref(2) }];
  assert.equal(validateExploration(plan, { region: ['International', 'Central'], currency: [] }), true);
  const { markdown } = await runExploration(store, plan, now, () => {});
  assert.match(markdown, /returning customers as of Nov 1, 2026 \| USD 97,790\.00/);
  assert.match(markdown, /first-time customers as of Nov 1, 2026 \| USD 30,340\.00/);
  assert.match(markdown, /USD 38,100\.00\*\* higher than/);
  assert.match(markdown, /Removed Largest Deals[\s\S]*?\[Harbor Fabrication\].*USD 38,100\.00/);
});

test('agent evaluation grounds the reporting unit and orders grouped changes from earlier to later', async t => {
  const store = await openFixture(t);
  const plan = makeExploration([october, november].map(window => ({
    ...window, terms: [term('currency', 'USD')], minCents: 2_000_000, minDeals: 3, groupBy: ['rep'], metrics: ['revenue', 'count'],
  })));
  plan.currency = 'USD';
  plan.calculations = [{ operation: 'group_delta', left: ref(0), right: ref(1) }];
  plan.summarize = true;
  const agent = createAgent({ store, clock: () => now, model: async ({ schemaName, input }) => {
    if (schemaName === 'memory_review') return { lookup: null, selected: [], changes: [], response: 'continue' };
    if (schemaName === 'memory_learn_binding') return { remember: true };
    if (schemaName !== 'sales_answer') return { action: 'explore', exploration: plan };
    return input.question.includes('checklist') ? { layout: 'checklist', answer: '- Review Avery Lane’s largest deals.\n- Compare the deal mix across periods.' }
      : { layout: 'summary', answer: 'Avery Lane led the ranking',
        approach: 'I required qualifying deals in both months so the same minimum applied to every rep.' };
  } });
  const question = 'Rank sales reps by the dollar change in revenue from October to November 2026 for deals worth at least USD 20,000 after conversion. Only include reps with 3 qualifying deals in each period.';
  const reply = await agent.ask(randomUUID(), question);
  assert.equal(reply.trace.route, 'Sales exploration');
  assert.equal(reply.message, 'Avery Lane led the ranking.');
  assert.equal(reply.trace.approach, 'I required qualifying deals in both months so the same minimum applied to every rep.');
  assert.match(reply.markdown, /\| Avery Lane \| USD 68,580\.00 \| USD 91,440\.00 \| \+USD 22,860\.00 \| 3 → 3 \|/);
  assert.match(reply.markdown, /at least 20,000 USD equivalent per deal/);
  assert.ok(reply.trace.steps.includes('Required at least 3 qualifying deals per sales rep in each period.'));
  assert.ok(reply.trace.steps.includes('Ranked each sales rep by the dollar change in revenue from October 2026 to November 2026, using deals worth at least $20,000 USD equivalent.'));
  const bothRankings = makeExploration([...plan.queries, ...plan.queries.map(query => ({ ...query, minCents: null }))]);
  bothRankings.currency = 'USD';
  bothRankings.calculations = [
    { operation: 'group_delta', left: ref(1), right: ref(0) },
    { operation: 'group_delta', left: ref(3), right: ref(2) },
  ];
  const comparison = await runExploration(store, bothRankings, now, () => {});
  assert.ok(comparison.trace.steps.includes('Ran the same ranking across all deal sizes to check whether the cutoff changed who led.'));

  const checklist = await agent.ask(randomUUID(), question + ' Please include a checklist of what to investigate.');
  assert.match(checklist.markdown, /^- Review Avery Lane’s largest deals\.\n- Compare the deal mix across periods\./);
  assert.match(checklist.markdown, /\| Avery Lane \|/);
});


test('planner preserves native denominations from lessons and validates converted thresholds in follow-ups', async t => {
  const store = await openFixture(t);
  const lexicon = vocabulary(await store.catalog(), []);
  const native = makeExploration([{ ...november, terms: [term('currency', 'CAD')], unit: 'native', metrics: ['count', 'revenue'] }]);
  native.currency = 'CAD';
  const question = 'How many blue tickets closed in November 2026, and what was their total in the recorded currency?';
  const nativeReply = await modelIntent(async () => ({ action: 'explore', exploration: native }), question, lexicon, now,
    localIntent(question, lexicon, now, null, 'new'), null, noTelemetry);
  assert.equal(nativeReply?.kind, 'explore');
  assert.equal(nativeReply.exploration.currency, 'CAD');

  const comparison = makeExploration([october, november].map(window => ({ ...window,
    terms: [term('region', 'West')], unit: 'usd', amountBasis: 'usd', minCents: 2500000 })));
  const previous = { filters: {}, exploration: comparison };
  const followUp = 'For this comparison only, raise the cutoff to USD 25,000. Redo both months.';
  const updated = await modelIntent(async () => ({ action: 'explore', exploration: comparison }), followUp, lexicon, now,
    localIntent(followUp, lexicon, now, previous, 'refine'), previous, noTelemetry);
  assert.equal(updated?.kind, 'explore');
  assert.equal(updated.exploration.currency, null);
  assert.ok(updated.exploration.queries.every(query => query.amountBasis === 'usd' && query.minCents === 2500000));
});
