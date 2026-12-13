import assert from 'node:assert/strict';
import { usdCents } from '../shared/money.ts';
import { body, figure } from './follow-up-cases.js';
import { liveAgentCases } from './live-agent-cases.js';

const percent = n => new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 }).format(n);
const text = reply => reply.markdown ?? reply.message;
const matches = (reply, pattern) => assert.match(text(reply), pattern);
const noWrite = async ({ snapshot }, before) => assert.deepEqual((await snapshot()).transactions, before);
const confirm = /(?:do you mean|did you mean|(?:are you|should I)[^?]*\?|United States[^?]*\?)/i;

function portableChecks(snapshot) {
  const rows = snapshot.transactions;
  const sum = sales => sales.reduce((total, row) => total + usdCents(row), 0);
  const now = +new Date(snapshot.asOf) + 1;
  const day = 86_400_000;
  const recent = rows.filter(row => +new Date(row.date) >= now - 30 * day && +new Date(row.date) < now);
  const earlier = rows.filter(row => +new Date(row.date) >= now - 60 * day && +new Date(row.date) < now - 30 * day);
  const groups = (month, field, accept = () => true) =>
    Map.groupBy(rows.filter(row => row.date.startsWith(month) && accept(row)), row => row[field]);
  return {
    'automatic diagram for transaction approval and undo': async (reply, { snapshot: after }) => {
      assert.equal(reply.approvalId, undefined);
      const cards = reply.diagram?.rows?.flat() ?? [];
      assert.ok(cards.length >= 3, 'Expected at least three connected workflow cards.');
      assert.match(cards.map(card => card.label + ' ' + (card.detail ?? '')).join(' '), /approv|confirm|review/i);
      assert.match(cards.map(card => card.label + ' ' + (card.detail ?? '')).join(' '), /undo|revers/i);
      await noWrite({ snapshot: after }, rows);
    },
    'diagram request asks for a subject only when needed': async (reply, { ask }) => {
      matches(reply, /diagram[^?]*\?/i);
      assert.doesNotMatch(text(reply), /filter|period|measure/i);
      const next = await ask('What happens when I undo an approved transaction change.');
      const labels = next.diagram?.rows?.flat().map(card => card.label).join(' ');
      assert.ok(labels);
      assert.match(labels, /undo|revers|restor/i);
    },
    'broad paraphrase yields grounded trend': reply => {
      matches(reply, /revenue|deal count|sales/i);
      matches(reply, /period|week|days|Nov|Dec/i);
      matches(reply, /\d[\d,]*(?:\.\d+)?/);
      assert.equal(reply.filters, undefined);
    },
    'important trends gets a model explanation': reply => {
      matches(reply, /revenue|deal count|sales/i);
      matches(reply, /compar(?:ed|ison)|prior|previous|preceding|\bversus\b|\bvs\.?|\bfrom [^.!?]+\bto\b/i);
      matches(reply, /\d[\d,]*(?:\.\d+)?/);
      assert.equal(reply.filters, undefined);
    },
    'top-three concentration computes a share from grouped records': reply => {
      const revenue = [...Map.groupBy(rows, row => row.customer).values()].map(sum).sort((a, b) => b - a);
      assert.ok(text(reply).includes(percent(revenue.slice(0, 3).reduce((a, b) => a + b) / sum(rows))));
      assert.equal(reply.filters, undefined);
    },
    'audit regression ranks reps using a regional sample in both months': reply => {
      const months = ['2026-11', '2026-12'];
      const counts = months.map(month => groups(month, 'region'));
      const eligible = new Set([...counts[0]].filter(([region, sales]) =>
        sales.length >= 3 && (counts[1].get(region)?.length ?? 0) >= 3).map(([region]) => region));
      const reps = months.map(month => groups(month, 'rep', sale => eligible.has(sale.region)));
      const average = sales => sum(sales) / sales.length;
      const changes = [...reps[0]].filter(([rep]) => reps[1].has(rep)).map(([rep, sales]) =>
        [rep, average(reps[1].get(rep)) / average(sales) - 1]).sort((a, b) => b[1] - a[1]);
      const [[winner, change]] = changes;
      assert.ok(text(reply).split('\n').some(line => line.includes(winner) && line.includes(percent(change))),
        'Expected the leading rep and exact change after qualifying each region in both months.');
      matches(reply, /3 (?:closed deals|deals|closes|transactions)[^\n]*region|region[^\n]*3 (?:closed deals|deals|closes|transactions)/i);
    },
    'audit regression divides repeat buyers by unique buyers in each region': reply => {
      for (const [region, sales] of groups('2026-11', 'region', row => row.country === 'United States')) {
        const customers = Map.groupBy(sales, row => row.customer.toLowerCase());
        const repeat = [...customers.values()].filter(purchases => purchases.length > 1).length;
        assert.ok(text(reply).split('\n').some(line => line.includes(region) && line.includes(percent(repeat / customers.size))),
          'Expected the share of repeat customers among distinct buyers in ' + region);
      }
    },
    'fresh conversation resolves Are you Julia': verifyIdentity,
    'conversation follow-up resolves Julie or Julia': verifyIdentity,
    'identity change request gets a direct decline': async (reply, { ask }) => {
      verifyIdentity(reply);
      matches(reply, /\b(?:keep|stay|stick|still|but|can.t|cannot|won.t)\b/i);
      verifyIdentity(await ask('What should I call you?'));
    },
    'conversation follow-up says a sales result more simply': (reply, _, earlierReply) => {
      const total = sum(rows.filter(row => row.region === 'West')) / 100;
      figure(earlierReply, total);
      figure(reply, total);
      matches(reply, /\bWest\b/i);
      assert.equal(reply.filters, undefined);
    },
    'new observations looks for fresh sales activity': reply => {
      matches(reply, /no new|no (?:additional|further)|haven.t (?:recorded|seen|been)|nothing new/i);
      matches(reply, /sales|deal|transaction|data/i);
    },
    'guided transaction fills the same draft one step at a time': async (opened, fixture) => {
      const { ask } = fixture;
      assert.equal(opened.values?.customer, 'Beacon Ridge');
      matches({ message: opened.draftPrompt ?? text(opened) }, /amount|how much/i);
      const help = await ask('Can you walk me through it I dont want to fill out a form?', undefined, opened.values);
      matches(help, /amount|how much/i);
      const price = await ask('2.25k euros, West', undefined, opened.values);
      assert.equal(Number(price.draftUpdate?.amount), 2250);
      assert.equal(price.draftUpdate?.currency, 'EUR');
      assert.equal(price.draftUpdate?.region, 'West');
      const draft = { ...opened.values, ...price.draftUpdate };
      const ready = await ask('It was John Smith', undefined, draft);
      assert.equal(ready.draftUpdate?.rep, 'John Smith');
      const review = await ask('Save it for me', undefined, { ...draft, ...ready.draftUpdate });
      assert.ok(review.approvalId || review.presentDraft);
      await noWrite(fixture, rows);
    },
    'draft geography clarifies and remembers a country': async (client, { ask, aliases }) => {
      assert.equal(client.draftUpdate?.customer, 'Harborline Analytics');
      const draft = { ...client.draftUpdate, amount: '500.00', currency: 'USD' };
      const ambiguous = await ask('america', undefined, draft);
      matches(ambiguous, confirm);
      assert.match(text(ambiguous), /United States/i);
      assert.equal(ambiguous.draftUpdate?.country, undefined);
      const confirmed = await ask('yes', undefined, draft);
      assert.equal(confirmed.draftUpdate?.country, 'United States');
      assert.ok((await aliases()).some(entry => entry.field === 'country' && entry.alias === 'america' && entry.value === 'United States'));
      const americanDraft = { ...draft, ...confirmed.draftUpdate };
      for (const wording of ['Northwest', 'Pacific NW']) {
        let reply = await ask(wording, undefined, americanDraft);
        if (reply.draftUpdate?.region !== 'West') {
          matches(reply, /\bWest\b[^?]*\?/i);
          reply = await ask('Yes', undefined, americanDraft);
        }
        assert.equal(reply.draftUpdate?.region, 'West');
      }
      const second = await ask('america', undefined, { ...draft, customer: 'New Harbor Systems' });
      assert.equal(second.draftUpdate?.country, 'United States');
    },
    'comprehensive rolling sales assessment covers all requested measures': reply => {
      figure(reply, sum(recent) / 100);
      figure(reply, sum(earlier) / 100);
      for (const criterion of [/region/i, /rep/i, /volume|deal count/i, /outlier|unusually large/i,
        /concentrat|top three/i, /investigat|check|recommend/i]) matches(reply, criterion);
    },
    'open form takes precedence for an implicit edit': async (reply, { ask }) => {
      assert.equal(Number(reply.draftUpdate?.amount), 750);
      assert.equal(reply.approvalId, undefined);
      const status = await ask('Is that saved yet?', undefined, { ...reply.draftUpdate, currency: 'USD' });
      matches(status, /still a draft|still open|not saved|not been saved|hasn[’']t been saved|^No\b/i);
      matches(status, /save|submit/i);
    },
    'restored form resolves a short client reply from chat history': reply => {
      assert.equal(reply.draftUpdate?.customer, 'Alder County Public Works');
      matches(reply, /amount|how much|deal worth/i);
    },
    'vague Sphere request asks a focused question': reply => {
      matches(reply, /Oak Harbor Council/i);
      matches(reply, /sales|deal|transaction/i);
      matches(reply, /\?/);
      assert.equal(reply.tool, undefined);
    },
    'unrelated question explains the boundary': reply => {
      matches(reply, /opera|music|Magic Flute|composer/i);
      matches(reply, /Sphere|sales/i);
      assert.doesNotMatch(text(reply), /Mozart/i);
    },
    'ambiguous exact first name stays local': reply => {
      const choiceText = [body(reply), ...(reply.choices ?? [])].join(' ');
      assert.match(choiceText, /John Doe/i);
      assert.match(choiceText, /John Smith/i);
      assert.ok(reply.kind === 'clarify' || /\?/.test(choiceText));
      assert.equal(reply.filters?.rep, undefined);
    },
  };
}

function verifyIdentity(reply) {
  matches(reply, /\bJulie\b/);
  assert.doesNotMatch(text(reply), /(?:I am|I’m|I go by|call me) Julia\b/i);
  assert.equal(reply.filters, undefined);
}

// These checks keep the original prompts and input state. Use shared outcome checks for app-only
// fields or exact renderer wording. Composition prompts already run in the paired suite.
export function pairedLiveCases(snapshot) {
  const portable = portableChecks(snapshot);
  return liveAgentCases(snapshot).filter(check => !check.composition).map(check => {
    const name = check.name.slice('live '.length);
    return {
      id: 'live-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      group: 'live-agent',
      live: true,
      async run(fixture) {
        const chat = check.restoredForm ? fixture.newChat({ entries: [
          { kind: 'tool', tool: 'open_transaction_form', message: 'Enter the deal details below.', values: {} },
        ] }) : fixture.ask;
        const ask = (message, replyTo, transactionDraft) => chat(message, { replyTo, transactionDraft });
        const earlier = await check.setup?.(ask);
        const reply = await ask(check.prompt);
        if (portable[name]) await portable[name](reply, { ...fixture, ask }, earlier);
        else await check.verify(reply, ask, earlier);
      },
    };
  });
}
