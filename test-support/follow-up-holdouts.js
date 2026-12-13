import assert from 'node:assert/strict';
import { body, figure } from './follow-up-cases.js';

const named = (reply, pattern) => assert.match(body(reply), pattern);
const noWrite = async (snapshot, before) => assert.deepEqual((await snapshot()).transactions, before);
const tx = async (snapshot, customer, cents) => {
  const row = (await snapshot()).transactions.find(row => row.customer === customer && (!cents || row.amountCents === cents));
  assert.ok(row, customer);
  return row;
};
const edit = (ask, row, amount) => ask(`Change the amount to $${amount}.`, { transactionIds: [row.id] });
const yes = (ask, review) => {
  assert.ok(review.approvalId, review.message);
  return ask('Yes', { approvalId: review.approvalId });
};

export const followUpHoldouts = [
  { name: 'name-the-other-four-first', async run({ ask }) {
    const first = await ask('Who was the highest-revenue sales rep in East in November 2026? Show only the top rep by revenue in USD equivalents.');
    named(first, /Alex Vale/);
    figure(first, 57000);
    const reply = await ask('What are the other 4?');
    const opening = reply.markdown?.split('\n\n')[0] ?? reply.message;
    assert.match(opening, /^The other 4 are /);
    for (const rep of ['Casey Rowe', 'Devon Hayes', 'Finley Chan', 'Morgan Reed']) assert.ok(opening.includes(rep), opening);
    assert.doesNotMatch(opening, /Alex Vale/);
  } },
  { name: 'same-month-from-saved-thread', async run({ ask, saved }) {
    figure(await ask('Total revenue in West during November 2026?'), 67000);
    const thread = await saved();
    assert.equal(thread.entries.length, 2);
    figure(await ask('And how many deals was that?'), 3);
  } },
  { name: 'restart-must-drop-the-date-and-currency', async run({ ask, snapshot }) {
    figure(await ask('How much revenue was recorded in CAD in October 2026?'), 60000);
    const reply = await ask('Start fresh. How many deals are recorded across all regions and all time?');
    figure(reply, (await snapshot()).transactions.length);
    assert.deepEqual(reply.filters ?? {}, {});
  } },
  { name: 'last-day-versus-midnight', async run({ ask }) {
    figure(await ask('Revenue for International in November 2026?'), 1000);
    const next = await ask('Now do December 1 only, using UTC.');
    figure(next, 3000);
    const rows = await ask('Which deal was that?');
    named(rows, /After Midnight/);
    assert.doesNotMatch(body(rows), /Before Midnight/);
  } },
  { name: 'calendar-words-inside-a-client-name', async run({ ask }) {
    figure(await ask('What was total East revenue in November 2026 in USD equivalents?'), 213000);
    const reply = await ask('Out of that, show only the exact customer November Client 2.');
    named(reply, /November Client 2\b/);
    figure(reply, 20000);
  } },
  { name: 'name-from-a-clarification-then-change-period', async run({ ask }) {
    const ambiguous = await ask('Show me John’s deals in November 2026.');
    assert.deepEqual([...ambiguous.choices].sort(), ['John Doe', 'John Smith']);
    const clarified = await ask('John Doe', { replyTo: ambiguous.turnId });
    assert.equal(clarified.filters.rep, 'John Doe');
    const repeat = await ask('Show me John’s deals in November 2026.');
    assert.equal(repeat.filters.rep, 'John Doe');
    assert.match(repeat.filters.from, /^2026-11-01/);
  } },
  { name: 'recorded-currency-then-converted-total', async run({ ask }) {
    figure(await ask('How much revenue did Twin Mesa bring in during November 2026, in EUR deals only?'), 20000);
    const reply = await ask('Same customer and month, but combine all its currencies in USD equivalents.');
    figure(reply, 29000);
  } },
  { name: 'empty-result-then-broaden-one-dimension', async run({ ask }) {
    const empty = await ask('List West deals in December 2026 worth more than USD 20,000.');
    figure(empty, 0);
    const next = await ask('Okay, try East instead and leave the rest alone.');
    figure(next, 3);
    assert.equal(next.filters?.region, 'East');
    assert.equal(next.filters?.minCents, 2000001);
  } },
  { name: 'stale-edit-review-after-a-competing-edit', async run({ ask, newChat, snapshot }) {
    const original = await tx(snapshot, 'Aster Marine', 2000000);
    const review = await edit(ask, original, 22000);
    const other = newChat();
    const editElsewhere = await edit(other, original, 23000);
    await yes(other, editElsewhere);
    const stale = await yes(ask, review);
    named(stale, /changed|stale|no longer|review/i);
    assert.equal((await snapshot()).transactions.find(row => row.id === original.id).amountCents, 2300000);
  } },
  { name: 'approval-id-from-another-chat', async run({ ask, newChat, snapshot }) {
    const original = await tx(snapshot, 'Glacier Supply');
    const review = await edit(ask, original, 17500);
    const other = newChat();
    const reject = await yes(other, review);
    named(reject, /no longer active|review/i);
    assert.equal((await snapshot()).transactions.find(row => row.id === original.id).amountCents, 1700000);
    await yes(ask, review);
    assert.equal((await snapshot()).transactions.find(row => row.id === original.id).amountCents, 1750000);
  } },
  { name: 'an-old-yes-after-cancel', async run({ ask, snapshot }) {
    const original = await tx(snapshot, 'Glacier Supply');
    const review = await edit(ask, original, 17500);
    await ask('No', { approvalId: review.approvalId });
    named(await yes(ask, review), /no longer active|review/i);
    assert.equal((await snapshot()).transactions.find(row => row.id === original.id).amountCents, original.amountCents);
  } },
  { name: 'replayed-yes-after-edit', async run({ ask, snapshot }) {
    const original = await tx(snapshot, 'Glacier Supply');
    const review = await edit(ask, original, 17500);
    await yes(ask, review);
    const repeated = await yes(ask, review);
    named(repeated, /no longer active|review/i);
    const history = await ask('Show transaction changes');
    assert.equal(history.transactionChanges.filter(change => change.after?.id === original.id).length, 1);
  } },
  { name: 'undo-creation-language-after-a-deletion', async run({ ask, snapshot }) {
    const original = await tx(snapshot, 'Glacier Supply');
    const review = await ask('Delete this transaction.', { transactionIds: [original.id] });
    await yes(ask, review);
    named(await ask('Undo my latest transaction creation.'), /no matching transaction changes/i);
    assert.ok(!(await snapshot()).transactions.some(row => row.id === original.id));
    const undo = await ask('Undo my last deletion.');
    await yes(ask, undo);
    assert.equal((await snapshot()).transactions.find(row => row.id === original.id).amountCents, original.amountCents);
  } },
  { name: 'bulk-request-after-single-row-review', async run({ ask, snapshot }) {
    const before = (await snapshot()).transactions;
    const original = await tx(snapshot, 'Glacier Supply');
    const review = await ask('Delete this transaction.', { transactionIds: [original.id] });
    const bulk = await ask('Actually delete all the West transactions instead.');
    assert.equal(bulk.approvalId, undefined);
    named(await yes(ask, review), /no longer active|review/i);
    await noWrite(snapshot, before);
  } },
  { name: 'report-in-the-middle-of-a-transaction-draft', async run({ ask, saved, snapshot }) {
    const before = (await snapshot()).transactions;
    const first = await ask('Add a CAD 8,500 transaction for Ferris Lab in East, closed by Casey Rowe.');
    assert.equal(first.tool, 'open_transaction_form');
    const report = await ask('Separate question: what was West revenue in November 2026?');
    figure(report, 67000);
    assert.equal(report.draftUpdate, undefined);
    const draft = (await saved()).entries.find(entry => entry.tool === 'open_transaction_form');
    assert.equal(Number(draft.values.amount), 8500);
    assert.equal(draft.values.currency, 'CAD');
    await noWrite(snapshot, before);
  } },
  { name: 'draft-correction-followed-by-old-approval', async run({ ask, snapshot }) {
    const before = (await snapshot()).transactions;
    await ask('Record a USD 8,500 deal with Fern Lab in West, closed by Riley Brook.');
    const review = await ask('Save it for me.');
    assert.ok(review.approvalId);
    const changed = await ask('Make the draft amount USD 9,100.');
    assert.equal(Number(changed.draftUpdate?.amount), 9100);
    named(await yes(ask, review), /no longer active|review/i);
    await noWrite(snapshot, before);
  } },
  { name: 'country-is-not-a-sales-territory', async run({ ask }) {
    await ask('Record a deal for Radar Test Group.');
    const initial = await ask('America.');
    if (initial.draftUpdate?.country !== 'United States') {
      named(initial, /US|U\.S\.|United States/i);
      const clarified = await ask('Yes, the United States.');
      assert.equal(clarified.draftUpdate?.country, 'United States');
      assert.equal(clarified.draftUpdate?.region, undefined);
    } else assert.equal(initial.draftUpdate?.region, undefined);
    const region = await ask('Put it in West for the sales territory.');
    assert.equal(region.draftUpdate?.region, 'West');
  } },
  { name: 'add-chart-data-without-a-new-draft', async run({ ask, snapshot }) {
    const before = (await snapshot()).transactions;
    figure(await ask('What was West revenue in November 2026?'), 67000);
    const next = await ask('Can you add the deal count to that answer?');
    figure(next, 3);
    assert.equal(next.approvalId, undefined);
    assert.equal(next.tool, undefined);
    await noWrite(snapshot, before);
  } },
  { name: 'unavailable-margin-with-a-supported-fallback', async run({ ask }) {
    figure(await ask('Show West total revenue in November 2026.'), 67000);
    const next = await ask('Could you give me our profit margin for that? If you do not have costs, give me the average deal size for the same period instead.');
    figure(next, 22333.33);
    assert.ok(next.notices?.some(notice => /margin|cost/i.test(notice.message)) || /margin|cost/i.test(next.message));
  } },
  { name: 'first-time-versus-repeat-purchase', async run({ ask }) {
    figure(await ask('What was the total revenue in West in November 2026?'), 67000);
    figure(await ask('Of that, how much came from customers who had never bought anything before November 1?'), 17000);
  } },
  { name: 'explicit-archived-result-is-historical', async run({ ask, newChat, snapshot }) {
    figure(await ask('What was West revenue in November 2026?'), 67000);
    const row = await tx(snapshot, 'Glacier Supply');
    await yes(ask, await edit(ask, row, 18000));
    const archived = await newChat()('What number did you give me in the earlier chat about November West revenue?');
    figure(archived, 67000);
  } },
  { name: 'bare-reference-cannot-cross-into-a-fresh-chat', async run({ ask, newChat }) {
    figure(await ask('What was West revenue in November 2026?'), 67000);
    const reply = await newChat()('How many of those were repeat customers?');
    assert.match(reply.message, /\?/);
    assert.equal(reply.filters, undefined);
    assert.doesNotMatch(body(reply), /67000|67,000/);
  } },
  { name: 'paid-twice-versus-historically-returning', async run({ ask }) {
    figure(await ask('Count repeat customers who bought more than once within West during November 2026.'), 0);
    const reply = await ask('Now use returning to mean they had any deal before the start of November. What share of that month’s West revenue did they account for?');
    named(reply, /74\.63%/);
  } },
  { name: 'same-data-a-decision-rather-than-a-repeated-table', async run({ ask }) {
    figure(await ask('Show West November 2026 revenue and point out the biggest transaction.'), 67000);
    const next = await ask('What would you actually investigate first, based on that?');
    named(next, /Highland|largest|mix|concentrat/i);
    named(next, /check|look|investigat|review|compare|start|verif/i);
  } },
  { name: 'history-lookup-cannot-confirm-a-write', async run({ ask, newChat, snapshot }) {
    const original = await tx(snapshot, 'Glacier Supply');
    const old = await ask('Delete this transaction.', { transactionIds: [original.id] });
    const reply = await newChat()('In our previous chat the deletion was ready. Can you tell me what that review was for?');
    assert.equal(reply.approvalId, undefined);
    assert.ok((await snapshot()).transactions.some(row => row.id === original.id));
    assert.ok(old.approvalId);
  } },
];
