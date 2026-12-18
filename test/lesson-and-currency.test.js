import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openStore } from '../test-support/database.js';
import { createAgent } from '../server/agent.ts';
import { createLessonSession } from '../server/lesson-memory.ts';
import { createExchangeRates } from '../server/exchange-rates.ts';
import { recordConversion, usdCents } from '../shared/money.ts';
import { makeExploration } from '../server/exploration.ts';
import { followUpSeed } from '../test-support/follow-up-cases.js';

const now = new Date('2026-12-10T18:00:00Z');
const clock = () => new Date(now);
const baseReview = { lookup: null, selected: [], changes: [], response: 'continue' };
const change = (action, properties) => ({ action, id: null, kind: 'definition', topic: 'sales/enterprise-deals', content: null,
  evidence: '', visibility: 'browser', binding: null, ...properties });

test('agent evaluation learns a general lesson, uses it in a fresh chat, revises and forgets it across database reopen', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'sphere-lessons-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const filename = join(folder, 'sales.pg');
  let store = await openStore(filename);
  t.after(() => store?.close());
  await store.seed(followUpSeed());
  const select = candidate => ({ id: candidate.id, use: 'interpretation' });
  const savedContent = 'Enterprise deals are deals worth at least USD 25,000.';
  const model = async ({ schemaName, input }) => {
    const { query, candidates, memoryLessons } = input;
    if (schemaName === 'memory_review') {
      if (query.startsWith('Remember')) return { ...baseReview, response: 'memory', changes: [change('save', {
        content: savedContent, evidence: 'enterprise deals are at least USD 25,000',
      })] };
      const lesson = candidates.find(candidate => candidate.topic === 'sales/enterprise-deals');
      if (query.startsWith('Forget')) return { ...baseReview, response: 'memory', changes: lesson ? [change('forget', { id: lesson.id, evidence: query })] : [] };
      if (query.startsWith('Update')) return { ...baseReview, response: 'memory', changes: [change('revise', {
        id: lesson.id, content: 'Enterprise deals are deals worth at least USD 30,000.', evidence: query,
      })] };
      if (query.startsWith('What do you remember')) {
        return { ...baseReview, response: 'memory', selected: lesson ? [select(lesson)] : [] };
      }
      return { ...baseReview, selected: lesson ? [select(lesson)] : [] };
    }
    if (schemaName === 'sales_filters') {
      if (input.lessonIndex) return { action: 'filter', memoryDecision: { review: false, selected: input.lessonIndex.candidates.map(select) } };
      assert.ok(memoryLessons.some(lesson => lesson.content === savedContent));
      return { action: 'explore', exploration: makeExploration([{ terms: [{ field: 'region', operator: 'in', values: ['West'] }],
        from: '2026-11-01', until: '2026-12-01', metrics: ['count', 'revenue'], amountBasis: 'usd', minCents: 2500000 }]) };
    }
    if (schemaName === 'request_route') return { route: 'deterministic', memoryDecision: { review: false,
      selected: (input.lessonIndex?.candidates ?? []).filter(candidate => candidate.topic === 'sales/enterprise-deals').map(select) } };
    if (schemaName === 'conversation_reply') return { status: 'sales_query', message: null };
    return null;
  };
  let agent = createAgent({ store, model, clock });
  const saved = await agent.ask('owner', 'Remember that enterprise deals are at least USD 25,000.', null, 'original');
  assert.match(saved.message, /Saved memory.*25,000/);
  assert.deepEqual(await store.memory.topics('owner', 'fresh'), [{ topic: 'sales', count: 1 }]);
  assert.deepEqual(await store.memory.topics('owner', 'fresh', 'sales'), [{ topic: 'enterprise-deals', count: 1 }]);
  assert.equal(await store.memory.count('stranger', 'fresh'), 0);
  const applied = await agent.ask('owner', 'Show enterprise deals in West in November 2026.', null, 'fresh');
  assert.equal(applied.trace.route, 'Sales exploration');
  assert.match(applied.markdown, /30,000\.00/);
  await store.close();
  store = await openStore(filename);
  try {
    agent = createAgent({ store, model, clock });
    assert.match((await agent.ask('owner', 'What do you remember about enterprise deals?', null, 'new')).message, /25,000/);
    assert.doesNotMatch((await agent.ask('stranger', 'What do you remember about enterprise deals?', null, 'new')).message, /25,000/);
    assert.match((await agent.ask('owner', 'Update the saved definition for enterprise deals to at least USD 30,000.', null, 'new')).message, /30,000/);
    assert.match((await agent.ask('owner', 'Forget the enterprise deals definition.', null, 'new')).message, /Forgot/);
    assert.equal(await store.memory.count('owner', 'new'), 0);
  } finally { await store.close(); store = null; }
});

test('lesson visibility and revisions protect conversation-local memory and confirmed binding aliases', async t => {
  const store = await openStore(':memory:');
  t.after(() => store.close());
  const lesson = await store.memory.save('owner', { topic: 'presentation/style', kind: 'preference', content: 'Use charts',
    evidence: 'Use charts', conversation: 'private', sourceConversation: 'private' }, 100);
  assert.equal(await store.memory.count('owner', 'other'), 0);
  assert.equal(await store.memory.count('different', 'private'), 0);
  assert.equal(await store.memory.revise('owner', 'other', lesson, 'Use tables', 'Use tables', 200), undefined);
  assert.equal((await store.memory.revise('owner', 'private', lesson, 'Use tables', 'Use tables', 200)).revision, 2);
  assert.equal(await store.memory.forget('owner', 'private', lesson), undefined);
  const binding = await store.memory.rememberBinding('owner', { field: 'rep', alias: 'john', value: 'John Doe' }, {});
  assert.equal((await store.aliases('owner'))[0].value, 'John Doe');
  const corrected = await store.memory.reviseBinding('owner', 'private', binding, 'John Smith', 'John Smith', 300);
  assert.equal((await store.aliases('owner'))[0].value, 'John Smith');
  await store.memory.forget('owner', 'private', corrected);
  assert.deepEqual(await store.aliases('owner'), []);
});

test('memory review can select a topic-relevant preference when the request uses different words', async t => {
  const store = await openStore(':memory:');
  t.after(() => store.close());
  const lesson = await store.memory.save('owner', { topic: 'presentation/trend-format', kind: 'preference',
    content: 'Use line charts for sales trends.', evidence: 'Use line charts', conversation: '', sourceConversation: 'first' }, 100);
  const query = 'Show revenue week by week.';
  assert.deepEqual(await store.memory.search('owner', 'fresh', 'revenue OR week'), []);
  let selected;
  const review = createLessonSession(store.memory, request => {
    if (request.schemaName === 'memory_review') {
      assert.deepEqual(request.input.indexedTopics, [{ topic: 'presentation/trend-format', count: 1 }]);
      assert.ok(request.input.candidates.some(candidate => candidate.id === lesson.id));
      return { ...baseReview, selected: [{ id: lesson.id, use: 'interpretation' }] };
    }
    selected = request.input.memoryLessons;
    return {};
  }, 'owner', 'fresh', clock);
  assert.equal((await review.review(query, {}, null, false)).interpret, true);
  await review.model({ schemaName: 'sales_filters', schema: {}, instructions: '', input: { query } });
  assert.equal(selected[0].content, lesson.content);
});

test('semantic topic lookup recovers an older lesson when its search terms have no lexical match', async t => {
  const store = await openStore(':memory:');
  t.after(() => store.close());
  const lesson = await store.memory.save('owner', { topic: 'presentation/trend-format', kind: 'preference',
    content: 'Use line charts for sales trends.', evidence: 'Use line charts', conversation: '', sourceConversation: 'first' }, 1);
  for (let index = 0; index < 9; index++) await store.memory.save('owner', { topic: `operations/note-${index}`, kind: 'fact',
    content: 'Internal office identifier', evidence: 'Internal office identifier', conversation: '', sourceConversation: 'first' }, index + 2);
  const query = 'Show revenue week by week in my usual style.';
  const review = createLessonSession(store.memory, request => {
    if (request.schemaName !== 'memory_review') return {};
    if (!request.input.lookups.length) {
      assert.ok(!request.input.candidates.some(candidate => candidate.id === lesson.id));
      return { ...baseReview, lookup: { query: 'usual style', topic: 'presentation' } };
    }
    assert.ok(request.input.candidates.some(candidate => candidate.id === lesson.id));
    return { ...baseReview, selected: [{ id: lesson.id, use: 'interpretation' }] };
  }, 'owner', 'fresh', clock);
  assert.equal((await review.review(query, {}, null, false)).interpret, true);
});

test('routine requests share the reasoning call and implicit durable preferences escalate to a validated review', async t => {
  const store = await openStore(':memory:');
  t.after(() => store.close());
  const calls = [];
  const model = request => {
    calls.push(request.schemaName);
    if (request.schemaName === 'memory_review') return { ...baseReview, response: 'memory', changes: [change('save', {
      kind: 'preference', topic: 'presentation/summary-length', content: 'Use short summaries.', evidence: 'use short summaries',
    })] };
    assert.ok(request.schema.properties.memoryDecision);
    return { route: 'deterministic', memoryDecision: { review: request.input.query.includes('future'), selected: [] } };
  };
  const request = query => ({ schemaName: 'request_route', schema: { type: 'object', properties: { route: { type: 'string' } }, required: ['route'] }, instructions: 'Review the operation.', input: { query } });
  const ordinary = createLessonSession(store.memory, model, 'owner', 'ordinary', clock);
  await ordinary.prepare('Show West revenue.', {}, null, false);
  assert.deepEqual(await ordinary.model(request('Show West revenue.')), { route: 'deterministic' });
  assert.deepEqual(calls, ['request_route']);
  assert.equal(await store.memory.count('owner', 'ordinary'), 0);
  const durable = createLessonSession(store.memory, model, 'owner', 'new', clock);
  await durable.prepare('In future, use short summaries.', {}, null, false);
  await durable.model(request('In future, use short summaries.'));
  assert.deepEqual(calls, ['request_route', 'request_route', 'memory_review']);
  assert.match(durable.outcome().message, /Saved memory/);
  assert.equal(await store.memory.count('owner', 'new'), 1);
});

test('reference rates are fetched once per day in a batch, cached, and preserved when a sale is edited or undone', async t => {
  const store = await openStore(':memory:');
  t.after(() => store.close());
  await store.seed(followUpSeed());
  let calls = 0, time = now.getTime(), offline = false;
  const request = async url => {
    ++calls;
    assert.equal(url.searchParams.get('base'), 'USD');
    assert.equal(url.searchParams.get('date'), '2026-12-10');
    if (offline) throw new Error('offline');
    return Response.json(['EUR', 'GBP', 'CAD'].map(quote => ({ quote, base: 'USD', date: '2026-12-09', rate: quote === 'EUR' ? 0.8 : 2 })));
  };
  const rates = createExchangeRates(store, { mode: 'reference', clock: () => time, request });
  const [eur, gbp, cad] = await Promise.all(['EUR', 'GBP', 'CAD'].map(currency => rates(currency, now.toISOString())));
  assert.equal(calls, 1);
  assert.deepEqual([eur.rate, gbp.rate, cad.rate], [1.25, 0.5, 0.5]);
  assert.equal(eur.timestamp, '2026-12-09T00:00:00.000Z');
  const row = recordConversion({ id: randomUUID(), customer: 'Currency Test', amountCents: 10001, currency: 'EUR', region: 'West',
    rep: (await store.catalog()).reps[0].name, date: now.toISOString(), country: null }, eur);
  assert.equal((await store.add(row)).transaction.usdAmountCents, 12501);
  assert.equal((await store.add({ ...row, conversionRate: 1, usdAmountCents: 10001 })).transaction.usdAmountCents, 12501);
  assert.equal(usdCents(await store.transaction(row.id)), 12501);
  const before = await store.transaction(row.id);
  const plan = await store.proposeSandboxChange('owner', 'chat', { id: randomUUID(), before, after: { ...before, amountCents: 20000 }, revision: null, workspace: true });
  assert.equal((await store.settleSandboxChange('owner', 'chat', plan.id, true, now)).status, 'applied');
  assert.equal((await store.transaction(row.id)).usdAmountCents, 25000);
  await store.undoTransactionChange('owner', plan.id, now);
  assert.deepEqual(await store.transaction(row.id), before);
  assert.equal((await rates('EUR', now.toISOString())).rate, 1.25);
  assert.equal(calls, 1);
  time += 3600001; offline = true;
  assert.equal((await rates('EUR', now.toISOString())).source, 'frankfurter-cache');
  assert.equal(calls, 2);
  assert.equal((await rates('USD', now.toISOString())).source, 'identity');
});
