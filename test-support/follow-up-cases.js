import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export const followUpNow = '2026-12-20T18:00:00.000Z';

export function followUpSeed() {
  const rows = [];
  const reps = new Map();
  const add = (region, rep, month, day, dollars, customer, currency = 'USD') => {
    reps.set(rep, { name: rep, region });
    rows.push({ id: randomUUID(), region, rep, currency, customer, amountCents: dollars * 100,
      date: `2026-${month}-${String(day).padStart(2, '0')}T12:00:00.000Z` });
  };
  add('West', 'Riley Brook', '10', 5, 80000, 'Highland Systems');
  add('West', 'Riley Brook', '10', 8, 5000, 'Highland Systems');
  add('West', 'Riley Brook', '10', 12, 12000, 'Aster Marine');
  add('West', 'Sam Ortiz', '10', 14, 16000, 'Cobalt Studio');
  add('West', 'Riley Brook', '11', 4, 30000, 'Highland Systems');
  add('West', 'Sam Ortiz', '11', 8, 20000, 'Aster Marine');
  add('West', 'Sam Ortiz', '11', 13, 17000, 'Glacier Supply');
  add('West', 'Sam Ortiz', '12', 9, 12000, 'Cobalt Studio');
  add('East', 'Alex Vale', '10', 4, 40000, 'Fjord Works');
  add('East', 'Devon Hayes', '10', 10, 12000, 'Lakeside Works');
  add('East', 'Finley Chan', '10', 14, 2000, 'Bright Pine');
  add('East', 'Casey Rowe', '10', 16, 60000, 'Ironleaf', 'CAD');
  const east = {
    'Alex Vale': [20000, 19000, 18000], 'Casey Rowe': [30000, 19000], 'Devon Hayes': [25000, 19000],
    'Finley Chan': [34000], 'Morgan Reed': [29000],
  };
  let day = 1;
  for (const [rep, amounts] of Object.entries(east)) {
    for (const dollars of amounts) add('East', rep, '11', day++, dollars, `November Client ${day}`);
  }
  add('East', 'Casey Rowe', '12', 2, 26000, 'Fjord Works');
  add('East', 'Morgan Reed', '12', 6, 32000, 'Lakeside Works');
  add('East', 'Devon Hayes', '12', 8, 24000, 'Bright Pine');
  add('Central', 'John Smith', '11', 7, 20000, 'Twin Mesa', 'EUR');
  add('Central', 'John Doe', '11', 21, 10000, 'Twin Mesa', 'CAD');
  add('International', 'Noor Wright', '11', 30, 1000, 'Before Midnight');
  rows.at(-1).date = '2026-11-30T23:59:59.999Z';
  add('International', 'Noor Wright', '12', 1, 3000, 'After Midnight');
  rows.at(-1).date = '2026-12-01T00:00:00.000Z';
  return { rows, reps: [...reps.values()], source: 'follow-up-regression' };
}

export const body = reply => [reply.message, reply.markdown, reply.salesBreakdown, ...reply.interpretation ?? [],
  ...Object.values(reply.filters ?? {}), ...(reply.transactionPreview?.deals ?? reply.report?.deals ?? []).map(deal => deal.customer)].filter(Boolean).join('\n');
export function figure(reply, value) {
  const reports = reply.reports ?? (reply.report ? [reply.report] : []);
  const amounts = [reply.transactionPreview?.total, ...reports.flatMap(report => [report.count, report.dealCount,
    report.cents != null ? report.cents / 100 : null]),
    ...[...body(reply).matchAll(/\b\d[\d,]*(?:\.\d+)?\b(?!%)/g)].map(([digits]) => Number(digits.replaceAll(',', '')))];
  assert.ok(amounts.includes(value), `Expected ${value.toLocaleString('en-US')} in ${body(reply)}`);
}

export const followUpCases = [
  { name: 'disclose-an-ambiguous-name-and-understand-a-retraction', async run({ ask, snapshot }) {
    await ask('Do you keep a list of prospective customers?');
    const ambiguous = await ask('I think Marmalade would be a good fit.');
    await ask('Marmalade is actually the name of a company.');
    const retraction = await ask('JK');

    assert.match(ambiguous.message, /Marmalade/i);
    assert.match(ambiguous.message, /assum|take .* to mean|if you mean|do you mean|are you referring to/i);
    assert.match(ambiguous.message, /company|customer|business|prospect|account/i);
    assert.equal(ambiguous.tool, undefined);
    assert.equal(ambiguous.filters, undefined);

    assert.equal(retraction.kind, 'note');
    assert.equal(retraction.reasonCode, undefined);
    assert.match(retraction.message, /got it|no worries|fair enough|jok|understood|all good|no problem/i);
    assert.doesNotMatch(retraction.message, /\?|\bJK\b|transaction|look up/i);
    assert.equal(retraction.tool, undefined);
    assert.equal(retraction.filters, undefined);
    assert.ok(!(await snapshot()).transactions.some(row => row.customer === 'Marmalade'));
  } },
  { name: 'return-to-first-comparison', async run({ ask, saved }) {
    const west = await ask('Compare total revenue in October and November 2026 for West. Count only deals recorded in USD worth at least $10,000. Show both period totals.');
    figure(west, 108000);
    figure(west, 67000);
    for (const question of ['How do I clear filters?', 'How do I change the chart type?', 'Where can I find old conversations?']) await ask(question);
    const reply = await ask('Go back to the first comparison. Same rules, but do East. Keep the West answer handy so we can compare.');
    figure(reply, 52000);
    figure(reply, 213000);
    assert.match(body(reply), /East/);
    figure((await saved()).entries[1], 108000);
  } },
  { name: 'explain-who-dropped-out', async run({ ask }) {
    const first = await ask('Rank the top three sales reps by November 2026 revenue in East, counting only deals worth at least $10,000 in USD equivalents.');
    for (const rep of ['Alex Vale', 'Casey Rowe', 'Devon Hayes']) assert.match(body(first), new RegExp(rep));
    const second = await ask('Raise the cutoff to $25k.');
    const opening = second.markdown?.split('\n\n')[0] ?? second.message;
    assert.match(opening, /Alex Vale dropped out with no qualifying deals/);
    assert.match(opening, /Devon Hayes dropped out after being outranked/);
    for (const rep of ['Finley Chan', 'Casey Rowe', 'Morgan Reed']) assert.match(body(second), new RegExp(rep));
    const reply = await ask('Who dropped out, and did they stop qualifying or just get outranked?');
    const lines = body(reply).split('\n');
    assert.ok(lines.some(line => /Alex Vale/.test(line) && /no qualif|no deals|zero|no longer qualif|stopped qualif|below|none|\| 0 \|/i.test(line)), body(reply));
    assert.ok(lines.some(line => /Devon Hayes/.test(line) && /outrank|ranked fourth|fourth|4th|still qualif|25,?000/i.test(line)), body(reply));
  } },
  { name: 'exclude-one-outlier', async run({ ask, snapshot }) {
    const first = await ask('Compare West revenue in October and November 2026 in USD equivalents. Identify the single largest deal by customer, date, and amount.');
    assert.match(body(first), /Highland Systems/);
    assert.match(body(first), /2026-10-05|Oct(?:ober|\.)? 0?5\b|5 Oct(?:ober|\.)?/i);
    figure(first, 80000);
    const reply = await ask('Take that one out and redo the comparison. Is the decline still there?');
    figure(reply, 33000);
    figure(reply, 67000);
    assert.match(body(reply), /increas|grew|growth|up|rose|ris(?:e|ing)|higher/i);
    assert.deepEqual((await snapshot()).transactions.filter(row => row.customer === 'Highland Systems').map(row => row.amountCents).sort(),
      [3000000, 500000, 8000000].sort());
  } },
  { name: 'historic-quote-versus-current-total', async run({ ask, snapshot }) {
    const first = await ask('What was total revenue in West in November 2026 in USD equivalents?');
    figure(first, 67000);
    const transaction = (await snapshot()).transactions.find(row => row.customer === 'Highland Systems' && row.amountCents === 3000000);
    const review = await ask('Change the amount to $34,000.', { transactionIds: [transaction.id] });
    assert.equal(review.sandboxPlan?.status, 'pending', review.message);
    await ask('Yes', { approvalId: review.approvalId });
    assert.equal((await snapshot()).transactions.find(row => row.id === transaction.id).amountCents, 3400000);
    const reply = await ask('What did you quote me before I fixed it, and what is it now?');
    figure(reply, 67000);
    figure(reply, 71000);
  } },
  { name: 'borrow-only-the-cutoff', async run({ ask, newChat }) {
    await ask('For this November analysis, let’s define big West deals as worth at least $25,000 after conversion to USD. What revenue came from them?');
    const other = newChat();
    const reply = await other('In my previous chat about big West deals, we picked a cutoff. Use that cutoff for December in East.');
    figure(reply, 58000);
    assert.match(body(reply), /25,?000/);
    assert.match(body(reply), /East/i);
    assert.match(body(reply), /December|Dec /i);
  } },
  { name: 'distinguish-draft-from-filter', async run({ ask, snapshot, saved }) {
    const opened = await ask('Add a USD 12,000 transaction for Harbor Test Buyer in West, closed by Riley Brook.');
    assert.equal(opened.tool, 'open_transaction_form');
    const query = await ask('Separate question: show me East deals in November 2026 worth at least $12,000 USD.');
    assert.notEqual(query.trace?.route, 'Transaction draft', query.message);
    const before = (await snapshot()).transactions.length;
    const reply = await ask('Actually, make it 15.');
    assert.match(reply.message, /\?/);
    assert.match(reply.message, /draft|form/i);
    assert.match(reply.message, /filter|minimum|threshold|cutoff/i);
    assert.equal(reply.draftUpdate, undefined);
    assert.equal(reply.filters, undefined);
    assert.equal((await snapshot()).transactions.length, before);
    assert.equal(Number((await saved()).entries.find(entry => entry.tool === 'open_transaction_form').values.amount), 12000);
  } },
];
