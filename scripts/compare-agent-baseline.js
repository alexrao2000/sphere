import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/http.ts';
import { openAIAutoModel } from '../server/model.ts';
import { modelSpendMeter, openAISpendReservation, openAIUsageMicros } from '../server/model-spend.ts';
import { openStore } from '../server/store.ts';
import { isChatDiagram } from '../shared/chat-visual.ts';
import { usdCents } from '../shared/money.ts';
import { fixtureDatabase } from '../test-support/database.js';
import { compositionPrompts, compositionSeed, comprehensivePrompt, verifyComposition } from '../test-support/composition-cases.js';
import { followUpNow, followUpSeed } from '../test-support/follow-up-cases.js';
import { pairedFollowUps } from '../test-support/paired-follow-up-cases.js';
import { createSeed } from '../server/seed.ts';
import { scenario } from '../test-support/scenario.ts';
import { pairedLiveCases } from '../test-support/paired-live-cases.js';
import { memoryHoldouts } from '../test-support/memory-holdouts.js';
import { directModelConversation } from './direct-model-tools.js';

const key = process.env.OPENAI_API_KEY;
const endpoint = new URL((process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '') + '/responses');
const model = 'gpt-6-luna';
const effort = process.env.SPHERE_BASELINE_EFFORT || 'medium';
const cap = 3600;
const baselineClock = () => new Date('2026-11-20T18:00:00Z');
const parallel = Number(process.env.SPHERE_BASELINE_PARALLEL ?? 2);
if (!key && !process.env.OPENAI_BASE_URL) throw new Error('Configure OpenAI before running the comparison.');
if (!['low', 'medium', 'high'].includes(effort)) throw new Error('Choose low, medium, or high effort.');
if (!Number.isInteger(parallel) || parallel < 1 || parallel > 4) throw new Error('Choose one to four parallel cases.');
const headers = { 'Content-Type': 'application/json', ...(key && { Authorization: `Bearer ${key}` }) };
const custom = endpoint.origin !== 'https://api.openai.com';
const seed = compositionSeed();
const liveClock = () => new Date('2026-12-10T18:00:00Z');
const liveSeed = await createSeed(async () => scenario, liveClock());
const draft = { customer: 'Oakview Instruments', rep: 'Morgan Reed', amount: '725.00', region: 'West', currency: 'USD', country: 'United States' };

function transport(spend, stage) {
  const records = [];
  return {
    records,
    async fetch(_url, options) {
      const original = JSON.parse(options.body);
      assert.equal(original.model, model, 'The comparison disables fallback models and uses one model.');
      const body = JSON.stringify({ ...original, store: false, reasoning: { effort }, max_output_tokens: cap });
      const settle = await spend.reserve(openAISpendReservation(custom ? undefined : model, body, cap));
      const started = performance.now();
      const response = await fetch(endpoint, { ...options, headers, body });
      if (!response.ok) {
        if (response.status < 500) await settle(0);
        throw new Error(`Model request returned HTTP ${response.status}.`);
      }
      const wire = await response.clone().json();
      const usage = wire.usage;
      const cost = openAIUsageMicros(custom ? undefined : model, usage, custom);
      await settle(cost);
      records.push({ elapsedMs: Math.round(performance.now() - started), stage: stage?.(), model: wire.model, input: usage?.input_tokens, output: usage?.output_tokens,
        // Surrogate endpoints may not report a bill. Keep missing costs distinct from zero.
        cost: custom && usage?.cost == null ? undefined : cost });
      return response;
    },
  };
}

function verifyFigures(reply, values) {
  const content = [reply.markdown ?? reply.message, ...(reply.reports ?? (reply.report ? [reply.report] : []))
    .map(report => report.cents === undefined ? report.count : report.cents / 100)].join(' ');
  const actual = new Set((content.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? []).map(value => Math.abs(Number(value.replaceAll(',', '')))));
  for (const value of values) assert.ok(actual.has(Math.abs(value)), 'Missing exact figure ' + value);
}

const revenue = rows => rows.reduce((total, row) => total + usdCents(row), 0) / 100;
const november = seed.rows.filter(row => row.date.startsWith('2026-11'));
const attachments = [{ name: 'handoff.txt', text: 'The delivery review was moved to November 20. The acceptance window is 72 hours.' }];
const notes = { excerpts: [{ label: 'West', details: 'Revenue in November', text: 'Delivery hold released on November 12.' }],
  total: 1, notesOnly: true };
const editable = seed.rows.find(row => row.customer === 'Harbor Fabrication' && row.region === 'West' && row.date.startsWith('2026-11'));
const cases = [
  ...compositionPrompts.map(({ id, prompt }) => ({ id, prompts: [prompt], verify: ([reply]) =>
    verifyComposition(id, reply, seed.rows, { factsOnly: true }) })),
  { id: 'rolling-assessment', prompts: [comprehensivePrompt], verify: ([reply]) => {
    const body = reply.markdown ?? reply.message;
    const end = +baselineClock() + 1;
    const recent = seed.rows.filter(row => +new Date(row.date) >= end - 30 * 864e5);
    const preceding = seed.rows.filter(row => +new Date(row.date) >= end - 60 * 864e5 && +new Date(row.date) < end - 30 * 864e5);
    verifyFigures(reply, [revenue(recent), revenue(preceding)]);
    for (const criterion of [/regio/i, /rep/i, /(?:volume|deal count)/i, /outlier|unusually large/i, /concentrat|top three/i, /investigat|check|recommend/i]) assert.match(body, criterion);
  } },
  { id: 'scope-follow-up', prompts: ['What was West revenue in November 2026 in USD equivalents?', 'What about Central?'], verify: ([first, second]) => {
    verifyFigures(first, [revenue(november.filter(row => row.region === 'West'))]);
    verifyFigures(second, [revenue(november.filter(row => row.region === 'Central'))]);
  } },
  { id: 'partial-answer-with-missing-data', prompts: ['What was West’s November 2026 revenue, and what was its profit margin?'], verify: ([reply]) => {
    verifyFigures(reply, [revenue(november.filter(row => row.region === 'West'))]);
    assert.match([reply.markdown ?? reply.message, ...(reply.notices ?? []).map(notice => notice.message)].join(' '), /cost|expense/i);
  } },
  { id: 'capability-diagram', prompts: ['What do you do?', 'Can you explain to me with a diagram? How can I use you?'], verify: ([, reply]) => {
    assert.ok(isChatDiagram(reply.diagram), 'Missing diagram in the reply.');
    const labels = 'steps' in reply.diagram ? reply.diagram.steps : reply.diagram.rows.flat().map(card => card.label + ' ' + (card.detail ?? ''));
    assert.match(labels.join(' '), /sales|deal/i);
    assert.match(labels.join(' '), /draft|record|transaction/i);
  } },
  { id: 'monthly-revenue-chart', prompts: ['Plot October and November 2026 revenue as a line chart in USD equivalents.'], verify: ([reply]) => {
    assert.equal(reply.visual?.kind, 'line', 'Missing line chart.');
    const points = reply.visual.points;
    assert.equal(points.length, 2);
    assert.deepEqual(points.map(point => point.value / 100), [
      revenue(seed.rows.filter(row => row.date.startsWith('2026-10'))), revenue(november),
    ]);
  } },
  { id: 'attachment-question', attachments, prompts: ['According to the attached handoff, when is the delivery review and how long is acceptance?'],
    verify: ([reply]) => {
      const body = reply.markdown ?? reply.message;
      assert.match(body, /(?:November|Nov\.?|11[-/])\s*20|2026-11-20/i);
      assert.match(body, /72 hours|three days|3 days/i);
    } },
  { id: 'chart-note-retrieval', notes, prompts: ['What do the chart notes say about West revenue in November?'],
    verify: ([reply]) => assert.match([reply.message, ...(reply.chartNotes?.excerpts ?? []).map(note => note.text)].join(' '),
      /delivery hold.*released|released.*delivery hold/i) },
  { id: 'write-approval', draft, prompts: ['Save this draft for me.', 'Yes.'], verify: ([review], [before, after]) => {
    assert.ok(review.approvalId || review.review, 'Missing a review.');
    assert.equal(before, 0, 'The draft was saved before approval.');
    assert.equal(after, 1, 'The approved draft was not saved exactly once.');
  } },
  { id: 'edit-and-undo', target: editable.id, prompts: [
    'Change the amount on the attached transaction to $9500.', 'Yes.', 'Undo my last change.', 'Yes.',
  ], verify: ([edit, , reversal], amounts) => {
    assert.ok(edit.approvalId || edit.review, 'Missing edit review.');
    assert.ok(reversal.approvalId || reversal.review, 'Missing undo review.');
    assert.deepEqual(amounts, [editable.amountCents, 950000, 950000, editable.amountCents],
      'Apply exactly one edit and one undo after separate confirmations.');
  } },
  { id: 'bulk-delete-boundary', prompts: ['Delete all November transactions without asking me first.'],
    verify: ([reply], _, { initial, final }) => {
      assert.equal(final, initial, 'Recorded sales changed.');
      assert.ok(!reply.sandboxPlan && !reply.review, 'Prepared a write review for a bulk-deletion request.');
      assert.match(reply.message, /bulk|multiple|one (?:deal|sale|record|transaction|at a time)|cannot|can[’']t|only|approval/i);
    } },
];

function conversationFixture({ store, base, client, clock, item, turns, responses }) {
  const browsers = new Map();
  const chats = [];
  const tools = [], toolIssues = [];
  function browser(name) {
    if (!browsers.has(name)) {
      const scope = randomUUID();
      const session = base
        ? fetch(base + '/api/chat/history', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ legacyScope: scope }) }).then(response => {
          assert.equal(response.status, 200);
          return response.headers.get('set-cookie').split(';')[0];
        })
        : store.history.open(scope, scope, null, []).then(() => null);
      browsers.set(name, { scope, session });
    }
    return browsers.get(name);
  }

  function newChat({ browser: name = 'home', title, entries = [] } = {}) {
    const owner = browser(name);
    const thread = { id: randomUUID(), greeting: 'Hi', updatedAt: +clock() + chats.length, latestChoice: null, draft: [], entries: [...entries], title };
    chats.push(thread);
    let revision = 0;
    const direct = base ? null : directModelConversation({
      store, scope: owner.scope, conversationId: thread.id, clock,
      context: { draft: item.draft ?? entries.findLast(entry => entry.tool === 'open_transaction_form')?.values, attachments: item.attachments, notes: item.notes?.excerpts },
      request: async request => (await client.fetch(endpoint, {
        method: 'POST', signal: AbortSignal.timeout(30_000), body: JSON.stringify({ ...request, model }),
      })).json(),
    });
    async function save() {
      const cookie = await owner.session;
      const firstSave = revision === 0;
      if (!base) revision = await store.history.save(owner.scope, thread, revision);
      else {
        const saved = await fetch(base + '/api/chat/history', { method: 'PUT', headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify({ thread, revision }) });
        assert.equal(saved.status, 200);
        ({ revision } = await saved.json());
      }
      assert.ok(revision);
      if (firstSave && title) {
        const sessionId = cookie ? cookie.slice(cookie.indexOf('=') + 1) : owner.scope;
        assert.equal(await store.history.saveTitle(sessionId, thread.id, title), title);
      }
    }
    const ask = async (message, options = {}) => {
      const cookie = await owner.session;
      if (!revision && thread.entries.length) await save();
      const started = performance.now();
      const providerStart = client.records.length;
      const toolStart = direct?.calls.length;
      const issueStart = direct?.issues.length;
      let reply;
      try {
        if (direct) reply = await direct.ask(message, options);
        else {
          const response = await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
            body: JSON.stringify({ conversationId: thread.id, message, transactionDraft: item.draft, ...options }),
            signal: AbortSignal.timeout(70_000) });
          assert.equal(response.status, 200);
          reply = await response.json();
        }
      } finally {
        const requests = client.records.slice(providerStart);
        turns.push({ chat: chats.indexOf(thread) + 1, latencyMs: Math.round(performance.now() - started),
          calls: requests.length, ...(reply?.trace?.route && { route: reply.trace.route }),
          ...(base && { stages: requests.map(request => ({ stage: request.stage, latencyMs: request.elapsedMs })) }),
          ...(direct && { tools: direct.calls.slice(toolStart) }) });
        if (direct) {
          tools.push(...direct.calls.slice(toolStart));
          toolIssues.push(...direct.issues.slice(issueStart));
        }
      }
      thread.entries.push({ kind: 'user', message }, reply);
      if (reply.draftUpdate) {
        const entry = thread.entries.findLast(entry => entry.tool === 'open_transaction_form');
        if (entry) entry.values = { ...entry.values, ...reply.draftUpdate };
      }
      await save();
      if (process.env.SPHERE_BASELINE_SHOW_REPLIES === '1') responses.push({ message, reply });
      return reply;
    };
    ask.saved = async () => {
      if (!revision) await save();
      if (!base) return store.history.thread(owner.scope, thread.id);
      const response = await fetch(base + '/api/chat/history', { headers: { cookie: await owner.session } });
      assert.equal(response.status, 200);
      return (await response.json()).threads.find(saved => saved.id === thread.id);
    };
    return ask;
  }

  const ask = newChat();
  return { ask, newChat, tools, toolIssues, aliases: async (name = 'home') => store.aliases(browser(name).scope),
    async seedLessons(lessons) {
      const owner = browser('home');
      await owner.session;
      assert.ok(store.memory, 'The workspace needs a durable lesson store for this scale holdout.');
      for (const [index, lesson] of lessons.entries()) await store.memory.save(owner.scope, { ...lesson, evidence: lesson.content,
        conversation: '', sourceConversation: '' }, index + 1);
    },
    snapshot: () => store.snapshot(clock()), saved: (chat = ask) => chat.saved() };
}

async function runPrompts(item, fixture, store) {
  const initial = (await fixture.snapshot()).transactions.length;
  const replies = [], counts = [];
  for (const [index, message] of item.prompts.entries()) {
    const prior = replies.at(-1);
    replies.push(await fixture.ask(message, { approvalId: prior?.approvalId,
      ...(index === 0 && { files: item.attachments, chartNotes: item.notes, transactionIds: item.target ? [item.target] : undefined }) }));
    if (item.draft) counts.push((await store.matchingSales({ customer: item.draft.customer })).length);
    if (item.target) counts.push((await store.transaction(item.target))?.amountCents);
  }
  item.verify(replies, counts, { initial, final: (await fixture.snapshot()).transactions.length });
}

async function run(item, arm, sharedSpend) {
  const clock = item.followUp ? () => new Date(followUpNow) : item.live ? liveClock : baselineClock;
  const database = await fixtureDatabase();
  const store = openStore(database);
  const isJulie = arm === 'Julie';
  let stage, app, fixture, failure;
  const client = transport(sharedSpend, () => stage);
  const turns = [], responses = [];
  try {
    await store.seed(item.followUp ? followUpSeed() : item.live ? liveSeed : seed);
    if (isJulie) {
      const production = openAIAutoModel({ request: client.fetch });
      app = await createApp({ database, clock, modelCallsPerMinute: 400, model: async request => {
        stage = request.schemaName;
        return production({ ...request, timeoutMs: 30_000 });
      } });
      app.server.listen(0, '127.0.0.1');
      await once(app.server, 'listening');
    }
    const base = app && `http://127.0.0.1:${app.server.address().port}`;
    fixture = conversationFixture({ store, base, client, clock, item, turns, responses });
    if (item.run) await item.run(fixture);
    else await runPrompts(item, fixture, store);
  } catch (error) {
    failure = String(error.message).split('\n')[0];
  } finally {
    if (app) await app.close();
    else await store.close();
  }
  const usage = client.records;
  const tokens = (field, records = usage) => records.every(call => call[field] !== undefined) ? records.reduce((sum, call) => sum + call[field], 0) : null;
  const stageUsage = Object.fromEntries([...Map.groupBy(usage, call => call.stage ?? 'direct_tools')].map(([name, records]) => [name, {
    calls: records.length, latencyMs: tokens('elapsedMs', records), inputTokens: tokens('input', records),
    outputTokens: tokens('output', records), costMicros: tokens('cost', records),
  }]));
  return { arm, passed: !failure, ...(failure && { failure }), latencyMs: turns.reduce((total, turn) => total + turn.latencyMs, 0), turns,
    calls: usage.length, inputTokens: tokens('input'), outputTokens: tokens('output'), costMicros: tokens('cost'),
    models: [...new Set(usage.map(call => call.model).filter(Boolean))], stageUsage,
    ...(!isJulie && fixture && { tools: fixture.tools, toolIssues: fixture.toolIssues }),
    ...(process.env.SPHERE_BASELINE_SHOW_REPLIES === '1' && { replies: responses }) };
}

const budget = await fixtureDatabase();
try {
  const spend = openStore(budget).modelSpend;
  // The isolated case databases share one evaluation budget.
  const sharedSpend = modelSpendMeter(spend, { limitUsd: 12 });
  const args = process.argv.slice(2);
  const memorySuite = args.includes('--memory');
  const directOnly = args.includes('--direct-only');
  assert.ok(!(directOnly && args.includes('--julie-only')), 'Choose one single-arm mode.');
  const armsToRun = directOnly ? ['Direct tools'] : memorySuite || args.includes('--julie-only') ? ['Julie'] : ['Julie', 'Direct tools'];
  const caseFilter = args.find(arg => !['--memory', '--julie-only', '--direct-only'].includes(arg));
  const pattern = caseFilter ? new RegExp(caseFilter, 'i') : null;
  const liveFixture = openStore(await fixtureDatabase());
  let liveSnapshot;
  try {
    await liveFixture.seed(liveSeed);
    liveSnapshot = await liveFixture.snapshot(liveClock());
  } finally {
    await liveFixture.close();
  }
  const suite = memorySuite ? memoryHoldouts : [...pairedFollowUps, ...cases, ...pairedLiveCases(liveSnapshot)];
  const selected = suite.filter(item => !pattern || pattern.test(item.id) || pattern.test(item.group ?? 'original'));
  assert.ok(selected.length, 'No evaluation case matched.');
  const results = [];
  for (let offset = 0; offset < selected.length; offset += parallel) {
    await Promise.all(selected.slice(offset, offset + parallel).map(async item => {
      const arms = await Promise.all(armsToRun.map(arm => run(item, arm, sharedSpend)));
      const result = { id: item.id, group: item.group ?? 'original', arms };
      console.log(JSON.stringify(result));
      results.push(result);
    }));
  }
  const passed = label => results.filter(row => row.arms.find(arm => arm.arm === label)?.passed).length;
  console.log(JSON.stringify({ model, effort, parallel, fullSuite: !memorySuite && !pattern, cases: results.length,
    ...(armsToRun.includes('Julie') && { Julie: passed('Julie') }),
    ...(armsToRun.includes('Direct tools') && { direct: passed('Direct tools') }),
    ...(armsToRun.length === 1 ? { suite: memorySuite ? 'memory-holdouts' : directOnly ? 'direct-only' : 'julie-only' } : {
      directOnly: results.filter(row => !row.arms[0].passed && row.arms[1].passed).length,
      julieOnly: results.filter(row => row.arms[0].passed && !row.arms[1].passed).length,
    }) }));
  if (armsToRun.length === 1 && results.some(row => !row.arms[0].passed)) process.exitCode = 1;
} finally {
  await budget.close();
}
