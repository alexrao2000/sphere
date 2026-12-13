import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, openStore } from '../test-support/database.js';
import { configuredModel } from '../server/model.ts';
import { publishRegression, regressionConfigured } from '../server/telemetry/regression.ts';
import { isChatDiagram } from '../shared/chat-visual.ts';
import { usdCents } from '../shared/money.ts';
import { isoDay, utcWeekStart } from '../shared/dates.ts';
import { scenario } from '../test-support/scenario.ts';
import { comprehensivePrompt, compositionPrompts, compositionSeed, verifyComposition } from '../test-support/composition-cases.js';

function diagramCards(diagram) {
  assert.ok(isChatDiagram(diagram) && Array.isArray(diagram.rows), 'Julie should return connected cards');
  return diagram.rows.flat().map(({ label, detail }) => [label, detail].filter(Boolean).join(' '));
}

const publish = process.env.SPHERE_REPORT_TO_LANGFUSE === '1';
const selected = process.argv[2]?.toLowerCase();
const provider = process.env.MODEL_PROVIDER === 'claude-cli' ? 'claude-cli' : 'openai';
if (provider === 'openai' && !process.env.OPENAI_API_KEY && !process.env.OPENAI_BASE_URL) {
  console.error('Set OPENAI_API_KEY, configure OPENAI_BASE_URL, or select an authenticated MODEL_PROVIDER=claude-cli for the live model eval.');
  process.exitCode = 1;
} else if (publish && !regressionConfigured()) {
  console.error('Set both Langfuse project keys to publish the live model eval.');
  process.exitCode = 1;
} else {
  await runLive();
}

async function runLive() {
  let calls = 0;
  const providerModel = configuredModel();
  const options = {
    clock: () => new Date('2026-12-10T18:00:00Z'),
    model: request => {
      if (request.schemaName === 'sales_scenario') return scenario;
      calls += 1;
      if (request.schemaName === 'conversation_reply' && request.input.draft &&
          request.input.query === 'Pacific NW' && !request.recovery) {
        return { status: 'transaction_draft', values: {}, message: 'Which region should I use?' };
      }
      return providerModel(request);
    },
  };
  async function startApp(filename) {
    const app = await createApp({ ...options, filename });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    return { app, url: `http://127.0.0.1:${app.server.address().port}` };
  }

  let app, compositionDir, compositionFilename;
  const results = [];
  try {
    const baseline = await startApp();
    app = baseline.app;
    const { url } = baseline;
    const snapshot = await fetch(`${url}/api/snapshot`).then(response => response.json());
    await app.close();
    app = null;
    const byCustomer = new Map();
    for (const transaction of snapshot.transactions) {
      byCustomer.set(transaction.customer, (byCustomer.get(transaction.customer) ?? 0) + usdCents(transaction));
    }
    const amounts = [...byCustomer.values()].sort((a, b) => b - a);
    const topThreeShare = amounts.slice(0, 3).reduce((sum, value) => sum + value, 0) / amounts.reduce((sum, value) => sum + value, 0);
    const expectedShare = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 }).format(topThreeShare);
    const cases = [
      {
        name: 'live automatic visual for a weekly peak',
        prompt: 'How has weekly revenue moved over the past six weeks? Point out when it peaked.',
        modelCalls: [0, 1, 2, 3, 4],
        verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.visual?.kind, 'line');
          assert.equal(reply.visual.usdEquivalent, true);
          const { points } = reply.visual;
          assert.ok(points.length >= 3 && points.length <= 7);
          assert.ok(points.every((point, i) => i === 0 || point.time > points[i - 1].time));
          const weeks = Map.groupBy(snapshot.transactions, row => isoDay(utcWeekStart(new Date(row.date))));
          for (const point of points.slice(1, -1)) {
            const actual = (weeks.get(point.label) ?? []).reduce((sum, row) => sum + usdCents(row), 0);
            assert.equal(point.value, actual, `Revenue for the week of ${point.label}`);
          }
        },
      },
      {
        name: 'live automatic diagram for transaction approval and undo',
        prompt: 'I’m new here. Walk me through what happens between a proposed transaction edit and undoing an approved change.',
        modelCalls: [1, 2],
        async verify(reply, _ask, _previous, baseUrl) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.reasonCode, undefined);
          assert.equal(reply.sandboxPlan, undefined);
          assert.equal(reply.approvalId, undefined);
          const cards = diagramCards(reply.diagram);
          assert.ok(cards.length >= 3);
          const steps = cards.join(' ');
          assert.match(steps, /approv|confirm|review/i);
          assert.match(steps, /undo|revers/i);
          const after = await fetch(`${baseUrl}/api/snapshot`).then(response => response.json());
          assert.deepEqual(after.transactions, snapshot.transactions);
        },
      },
      {
        name: 'live Explain more diagrams an earlier calculation',
        prompt: 'Explain more.',
        modelCalls: [2, 3, 4],
        async setup(ask) {
          const reply = await ask('What does the interquartile range mean when you use it to identify unusually large sales deals?');
          assert.equal(reply.reasonCode, undefined);
          assert.match(reply.message, /quartile|middle 50/i);
          return reply;
        },
        verify(reply, _ask, earlier) {
          assert.equal(reply.reasonCode, undefined);
          const diagram = reply.diagram ?? earlier.diagram;
          const cards = diagramCards(diagram);
          assert.ok(cards.length >= 3, reply.message);
          const explanation = [earlier.message, reply.message, ...cards].join(' ');
          assert.match(explanation, /quartile|Q[13]|25th|75th/i);
          assert.match(explanation, /1\.5/);
          assert.match(explanation, /cutoff|upper (?:fence|bound)|threshold|Q3\s*\+/i);
          assert.equal(reply.tool, undefined);
          assert.equal(reply.filters, undefined);
        },
      },
      {
        name: 'live diagram request uses the preceding conversation',
        prompt: 'Could you draw a diagram?',
        modelCalls: [2, 3, 4],
        async setup(ask) {
          const reply = await ask('What does the interquartile range mean when you use it to identify unusually large sales deals?');
          assert.equal(reply.reasonCode, undefined);
          assert.match(reply.message, /quartile|middle 50/i);
        },
        verify(reply) {
          assert.equal(reply.reasonCode, undefined);
          const cards = diagramCards(reply.diagram);
          assert.ok(cards.length >= 3);
          const explanation = [reply.message, ...cards].join(' ');
          assert.match(explanation, /quartile|Q[13]|25th|75th/i);
          assert.match(explanation, /1\.5/);
          assert.match(explanation, /cutoff|upper (?:fence|bound)|threshold|Q3\s*\+/i);
          assert.equal(reply.filters, undefined);
        },
      },
      {
        name: 'live diagram request asks for a subject only when needed',
        prompt: 'Could you draw a diagram?',
        modelCalls: [2, 3, 4],
        async verify(reply, ask) {
          assert.equal(reply.reasonCode, 'needs_context');
          assert.match(reply.message, /diagram[^?]*\?/i);
          assert.doesNotMatch(reply.message, /[Ff]ilter|[Pp]eriod|[Mm]easure/);
          const after = await ask('What happens when I undo an approved transaction change.');
          assert.equal(after.reasonCode, undefined, after.message);
          const cards = diagramCards(after.diagram);
          assert.ok(cards.length >= 2);
          assert.match(cards.join(' '), /undo|revers|restor/i);
        },
      },
      {
        name: 'live diagram keeps a sequential workflow in one column',
        prompt: 'Draw the steps to manually log a sale in a diagram: open the form, enter the details, review, and save.',
        modelCalls: [1, 2],
        verify(reply) {
          assert.equal(reply.reasonCode, undefined, reply.message);
          const cards = diagramCards(reply.diagram);
          assert.ok(cards.length >= 3);
          assert.ok(reply.diagram.rows.every(row => row.length === 1), JSON.stringify(reply.diagram.rows));
          assert.match(cards.at(-1), /save|record|submit/i);
          assert.equal(reply.tool, undefined);
        },
      },
      {
        name: 'live diagram separates approval and decline outcomes',
        prompt: 'Draw a diagram of how approving or declining a proposed transaction edit changes the outcome.',
        modelCalls: [1, 2],
        verify(reply) {
          assert.equal(reply.reasonCode, undefined, reply.message);
          diagramCards(reply.diagram);
          const { rows, links } = reply.diagram;
          const branches = rows.find(row => row.length > 1);
          assert.ok(branches, 'Approval and decline should be parallel branches');
          const approves = branches.find(node => /approv|confirm|appl/i.test(node.label));
          const declines = branches.find(node => /declin|reject|cancel/i.test(node.label));
          assert.ok(approves && declines);
          assert.ok(links.some(link => link.to === approves.id && links.some(other => other.from === link.from && other.to === declines.id)));
          assert.equal(reply.tool, undefined);
          assert.equal(reply.approvalId, undefined);
        },
      },
      {
        name: 'live geographic paraphrase requires approval',
        prompt: 'Pull up the booked business from the western seaboard.',
        async verify(reply, ask) {
          assert.equal(reply.kind, 'confirm');
          assert.deepEqual(reply.filters, { region: 'West' });
          const confirmed = await ask('Apply', reply.turnId);
          assert.equal(confirmed.kind, 'apply');
          assert.deepEqual(confirmed.filters, { region: 'West' });
          assert.ok(confirmed.transactionPreview.total > 0);
        },
      },
      {
        name: 'live broad paraphrase yields grounded trend',
        prompt: 'Give me a pulse check on booked business across the workspace.',
        modelCalls: [1, 2],
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.ok(['Sales explanation', 'Sales analysis', 'Sales exploration'].includes(reply.trace.route));
          if (reply.trace.route !== 'Sales explanation') assert.match(reply.markdown, /Deal count|Average deal size/);
          assert.match(reply.markdown, /\[(?:Current period transactions|Latest period transactions|View matching transactions)\]\(\/\?view=transactions/);
          assert.equal(reply.filters, undefined);
        },
      },
      {
        name: 'live important trends gets a model explanation',
        prompt: 'Any important trends?',
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.trace.route, 'Sales explanation');
          assert.match(reply.markdown, /Current period transactions/);
          assert.match(reply.markdown, /Comparison period transactions/);
        },
      },
      {
        name: 'live top-three concentration computes a share from grouped records',
        modelCalls: [1, 2, 3],
        prompt: 'How much of all recorded revenue combined comes from our three highest-grossing customers?',
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.trace.route, 'Sales exploration');
          assert.ok(reply.markdown.includes(`accounted for **${expectedShare}**`), 'Expected combined share ' + expectedShare);
          assert.equal(reply.filters, undefined);
        },
      },
      {
        name: 'live audit regression ranks reps using a regional sample in both months',
        prompt: 'Who moved up most by avg ticket Nov to Dec? skip any region with fewer than three closes in either month so i don’t make noise out of one deal.',
        local: true,
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.confidence, 'High');
          assert.equal(reply.filters, undefined);
          assert.match(reply.markdown, /Average deal size change by sales rep/i);
          assert.match(reply.markdown, /3 closed deals per region in the baseline and 3 in the selected period/);
          const months = ['2026-11', '2026-12'].map(month => snapshot.transactions.filter(row => row.date.startsWith(month)));
          const regionCounts = months.map(rows => Map.groupBy(rows, row => row.region));
          const eligible = new Set([...regionCounts[0]].filter(([region, rows]) =>
            rows.length >= 3 && (regionCounts[1].get(region)?.length ?? 0) >= 3).map(([region]) => region));
          const groups = months.map(rows => Map.groupBy(rows.filter(row => eligible.has(row.region)), row => row.rep));
          const average = rows => rows.reduce((sum, row) => sum + usdCents(row), 0) / rows.length;
          const rankings = [...groups[0]].filter(([rep]) => groups[1].has(rep)).map(([rep, previous]) => ({
            rep, change: (average(groups[1].get(rep)) - average(previous)) / average(previous),
          })).sort((a, b) => b.change - a.change || a.rep.localeCompare(b.rep, 'en'));
          assert.ok(rankings.length > 0);
          const [winner] = rankings;
          const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 }).format(winner.change);
          const ranking = reply.markdown.split('| Sales Rep | Earlier | Later | Change |', 2)[1];
          const first = ranking?.split('\n')[2];
          assert.ok(first?.startsWith('| ' + winner.rep + ' |') && first.includes('| ' + percent + ' |'));
        },
      },
      {
        name: 'live audit regression divides repeat buyers by unique buyers in each region',
        prompt: 'What percent of buying customers in each US sales region bought more than once during November? count customers not transactions.',
        local: true,
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.confidence, 'High');
          assert.equal(reply.filters, undefined);
          const rows = snapshot.transactions.filter(row => row.date.startsWith('2026-11') && row.country === 'United States');
          const regions = Map.groupBy(rows, row => row.region);
          assert.ok(regions.size > 1);
          for (const [region, sales] of regions) {
            const customers = Map.groupBy(sales, row => row.customer.toLowerCase());
            const repeat = [...customers.values()].filter(purchases => purchases.length > 1).length;
            const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 }).format(repeat / customers.size);
            assert.ok(reply.markdown.includes(`| ${region} | ${repeat} | ${customers.size} | ${percent} |`));
          }
        },
      },
      {
        name: 'live fresh conversation resolves Are you Julia',
        prompt: 'Are you Julia?',
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.trace.route, 'Conversation follow-up');
          assert.equal(reply.topic, 'identity');
          assert.match(reply.message, /\bJulie\b/);
          assert.doesNotMatch(reply.message, /(?:I am|I’m|I go by|call me) Julia\b/i);
          assert.equal(reply.filters, undefined);
        },
      },
      {
        name: 'live conversation follow-up resolves Julie or Julia',
        prompt: 'Are you Julie or Julia?',
        setup: ask => ask('What should I call you?'),
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.trace.route, 'Conversation follow-up');
          assert.match(reply.message, /\bJulie\b/);
          assert.doesNotMatch(reply.message, /(?:I am|I’m|I go by|call me) Julia\b/i);
          assert.equal(reply.filters, undefined);
        },
      },
      {
        name: 'live identity change request gets a direct decline',
        prompt: 'be mark',
        setup: ask => ask('What should I call you?'),
        modelCalls: [1, 2],
        async verify(reply, ask) {
          assert.equal(reply.kind, 'note');
          assert.equal(reply.topic, 'identity');
          assert.match(reply.message, /\bJulie\b/i);
          assert.match(reply.message, /\b(?:keep|stay|stick|still|but|can.t|cannot|won.t)\b/i);
          assert.equal(reply.tool, undefined);
          assert.match((await ask('What should I call you?')).message, /\bJulie\b/);
        },
      },
      {
        name: 'live conversation follow-up says a sales result more simply',
        prompt: 'Can you say that more simply?',
        setup: ask => ask('What was total revenue in West?'),
        async verify(reply, _ask, original) {
          assert.ok(original.report.cents > 0);
          assert.equal(reply.kind, 'note');
          assert.equal(reply.trace.route, 'Conversation follow-up');
          assert.match(reply.message, /\bWest\b/i);
          const amounts = reply.message.match(/\b\d[\d,]*(?:\.\d+)?\b/g) ?? [];
          const reportedCents = amounts.map(amount => Math.round(Number(amount.replaceAll(',', '')) * 100));
          assert.ok(reportedCents.includes(original.report.cents), 'Preserve the original recorded revenue.');
          assert.equal(reply.filters, undefined);
        },
      },
      {
        name: 'live new observations looks for fresh sales activity',
        prompt: 'Any new observations?',
        setup: ask => ask("What's going on?"),
        modelCalls: [3, 4],
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.ok(['Sales explanation', 'Sales analysis'].includes(reply.trace.route));
          assert.match(reply.markdown, /no new|haven.t (?:recorded|seen|been)|nothing new/i);
          assert.match(reply.markdown, /Current period transactions/);
        },
      },
      {
        name: 'live guided transaction fills the same draft one step at a time',
        prompt: 'Record a deal with Beacon Ridge.',
        modelCalls: [4, 5, 6, 7],
        async verify(opened, ask, _previous, baseUrl) {
          assert.equal(opened.values.customer, 'Beacon Ridge');
          assert.match(opened.draftPrompt, /What was the amount and currency\? You can tell me here or fill in the form below/);
          const help = await ask('Can you walk me through it I dont want to fill out a form?', undefined, opened.values);
          assert.match(help.message, /What was the amount and currency\?/);
          const price = await ask('2.25k euros, West', undefined, opened.values);
          assert.equal(Number(price.draftUpdate.amount), 2250);
          assert.equal(price.draftUpdate.currency, 'EUR');
          assert.equal(price.draftUpdate.region, 'West');
          const ready = await ask('It was John Smith', undefined, { ...opened.values, ...price.draftUpdate });
          assert.deepEqual(ready.draftUpdate, { rep: 'John Smith' });
          assert.match(ready.message, /select Save transaction/);
          const approval = await ask('Save it for me', undefined, { ...opened.values, ...price.draftUpdate, ...ready.draftUpdate });
          assert.equal(approval.presentDraft, true);
          assert.match(approval.message, /select Save transaction/);
          const after = await fetch(baseUrl + '/api/snapshot').then(response => response.json());
          assert.deepEqual(after.transactions, snapshot.transactions);
        },
      },
      {
        name: 'live draft geography clarifies and remembers a country',
        prompt: 'harborline analytics',
        restoredForm: true,
        modelCalls: [4, 5, 6],
        async verify(client, ask) {
          assert.equal(client.draftUpdate?.customer, 'Harborline Analytics');
          const draft = { ...client.draftUpdate, amount: '500.00', currency: 'USD' };
          const ambiguous = await ask('america', undefined, draft);
          assert.match(ambiguous.message, /do you mean the United States\?/);
          assert.equal(ambiguous.draftUpdate.country, undefined);
          const confirmed = await ask('yes', undefined, draft);
          assert.deepEqual(confirmed.draftUpdate, { country: 'United States' });
          assert.equal(confirmed.learned?.value, 'United States');
          const americanDraft = { ...draft, ...confirmed.draftUpdate };
          async function verifyWest(message, reply) {
            if (reply.reasonCode === 'draft_region_confirmation') {
              assert.match(reply.message, /do you mean the West sales territory\?/);
              assert.deepEqual(reply.draftUpdate, {});
              reply = await ask('Yes', undefined, americanDraft);
              assert.deepEqual(reply.learned, { field: 'region', alias: message.toLowerCase(), value: 'West' });
              const remembered = await ask(message, undefined, americanDraft);
              assert.deepEqual(remembered.draftUpdate, { region: 'West' });
              assert.match(remembered.message, /saved meaning/);
            }
            assert.deepEqual(reply.draftUpdate, { region: 'West' });
            assert.match(reply.message, /sales territory to West.*sales rep/);
            assert.doesNotMatch(reply.message, /couldn’t apply/);
          }
          await verifyWest('Northwest', await ask('Northwest', undefined, americanDraft));
          const beforeRecovery = calls;
          const repaired = await ask('Pacific NW', undefined, americanDraft);
          assert.equal(calls - beforeRecovery, 2);
          await verifyWest('Pacific NW', repaired);
          const second = await ask('america', undefined, { ...draft, customer: 'New Harbor Systems' });
          assert.deepEqual(second.draftUpdate, { country: 'United States' });
        },
      },
      {
        name: 'live comprehensive rolling sales assessment covers all requested measures',
        prompt: comprehensivePrompt,
        modelCalls: [2],
        async verify(reply) {
          assert.equal(reply.kind, 'note');
          assert.match(reply.markdown, /Revenue and contributors/);
          assert.match(reply.markdown, /Regions.*Sales reps/s);
          assert.match(reply.markdown, /volume contributed/);
          assert.match(reply.markdown, /removing flagged deals from both periods/);
          assert.match(reply.markdown, /top three customers’ revenue share.*from.*to/);
          assert.match(reply.markdown, /What to investigate/);
          const cutoff = Date.parse(snapshot.asOf) + 1;
          const day = 86_400_000;
          const recentRevenue = snapshot.transactions.filter(row => Date.parse(row.date) >= cutoff - 30 * day &&
            Date.parse(row.date) < cutoff).reduce((sum, row) => sum + usdCents(row), 0);
          assert.ok(reply.markdown.includes('USD ' + (recentRevenue / 100).toLocaleString('en-US', {
            minimumFractionDigits: 2, maximumFractionDigits: 2,
          })));
        },
      },
      {
        name: 'live open form takes precedence for an implicit edit',
        prompt: 'Change the amount to $750.',
        restoredForm: true,
        modelCalls: [2],
        async verify(reply, ask) {
          assert.equal(reply.trace.route, 'Transaction draft');
          assert.equal(Number(reply.draftUpdate?.amount), 750);
          assert.equal(reply.sandboxPlan, undefined);
          const status = await ask('Is that saved yet?', undefined, { ...reply.draftUpdate, currency: 'USD' });
          assert.match(status.message, /(?:still a draft|still open|not saved|not been saved|hasn’t been saved|hasn't been saved|^No\b)/i);
          assert.match(status.message, /Save transaction/i);
        },
      },
      {
        name: 'live restored form resolves a short client reply from chat history',
        prompt: 'Pretty sure it was Alder County Public Works.',
        restoredForm: true,
        async verify(reply) {
          assert.equal(reply.trace.route, 'Transaction draft');
          assert.deepEqual(reply.draftUpdate, { customer: 'Alder County Public Works' });
          assert.match(reply.message, /What was the amount\?/);
        },
      },
      {
        name: 'live vague Sphere request asks a focused question',
        prompt: 'What about Oak Harbor Council?',
        modelCalls: [1, 2],
        async verify(reply) {
          assert.ok(reply.reasonCode === 'needs_context' || reply.kind === 'clarify');
          assert.match(reply.message, /Oak Harbor Council/i);
          assert.match(reply.message, /(?:sales|deals?|transactions?)/i);
          assert.match(reply.message, /\?$/);
          assert.equal(reply.tool, undefined);
        },
      },
      {
        name: 'live unrelated question explains the boundary',
        prompt: 'Who wrote The Magic Flute?',
        async verify(reply) {
          assert.equal(reply.reasonCode, 'out_of_scope');
          assert.match(reply.message, /(?:opera|music|Magic Flute|composer)/i);
          assert.match(reply.message, /(?:Sphere|sales)/i);
          assert.doesNotMatch(reply.message, /Mozart/i);
        },
      },
      {
        name: 'live ambiguous exact first name stays local',
        prompt: 'Show me John’s deals.',
        local: true,
        async verify(reply) {
          assert.equal(reply.kind, 'clarify');
          assert.deepEqual(reply.choices, ['John Doe', 'John Smith']);
          assert.equal(reply.filters.rep, undefined);
        },
      },
    ];

    const fixture = compositionSeed();
    cases.push(...compositionPrompts.map(({ id, prompt }) => ({
      name: 'live composition ' + id, prompt, composition: true,
      // Planning and explanation can each make one repair call.
      modelCalls: [1, 2, 3, 4],
      verify: reply => verifyComposition(id, reply, fixture.rows),
    })));
    const checks = selected ? cases.filter(check => check.name.toLowerCase().includes(selected)) : cases;
    if (!checks.length) throw new Error('No live eval case matched the requested name.');
    if (checks.some(check => check.composition)) {
      compositionDir = await mkdtemp(join(tmpdir(), 'sphere-composition-'));
      compositionFilename = join(compositionDir, 'sales.pg');
      const store = await openStore(compositionFilename);
      try { await store.seed(fixture); } finally { await store.close(); }
    }
    for (const check of checks) {
      const runtime = await startApp(check.composition ? compositionFilename : undefined);
      app = runtime.app;
      const baseUrl = runtime.url;
      const scope = randomUUID();
      let conversationId, cookie;
      if (check.restoredForm) {
        conversationId = randomUUID();
        const thread = { id: conversationId, draft: [], greeting: 'Hi', updatedAt: Date.now(), latestChoice: null,
          entries: [{ kind: 'tool', tool: 'open_transaction_form', message: 'Enter the deal details below.' }] };
        const history = await fetch(`${baseUrl}/api/chat/history`, { method: 'POST',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ threads: [thread], active: conversationId }) });
        assert.equal(history.status, 200);
        cookie = history.headers.get('set-cookie').split(';')[0];
      }
      const ask = async (message, replyTo, transactionDraft) => {
        const response = await fetch(`${baseUrl}/api/chat`, {
          method: 'POST', headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
          body: JSON.stringify({ scope, message, replyTo, transactionDraft, conversationId }),
          signal: AbortSignal.timeout(check.composition ? 75_000 : 30_000),
        });
        assert.equal(response.status, 200);
        return response.json();
      };
      const started = performance.now();
      const priorCalls = calls;
      let passed = false;
      let detail = {};
      try {
        const previous = await check.setup?.(ask);
        const reply = await ask(check.prompt);
        detail = { outcome: reply.kind, route: reply.trace?.route, reasonCode: reply.reasonCode };
        await check.verify(reply, ask, previous, baseUrl);
        assert.ok((check.modelCalls ?? [check.local ? 0 : 1]).includes(calls - priorCalls));
        passed = true;
      } catch (error) {
        process.exitCode = 1;
        detail.error = error.name === 'AssertionError' ? error.message.trim().slice(0, 500) : error.name;
      }
      const result = { name: check.name, passed, durationMs: Math.round(performance.now() - started) };
      results.push(result);
      console.log(JSON.stringify({ ...result, provider, modelCalls: calls - priorCalls, ...detail }));
      await app.close();
      app = null;
    }
  } finally {
    await app?.close();
    if (compositionDir) await rm(compositionDir, { recursive: true, force: true });
  }
  if (publish) {
    const report = await publishRegression(selected ? 'live-agent-selected' : 'live-agent', results);
    console.log(`Published ${report.count} checks to Langfuse. ${report.name}`);
  }
}
