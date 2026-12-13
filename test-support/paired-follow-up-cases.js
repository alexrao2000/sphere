import assert from 'node:assert/strict';
import { body, figure, followUpCases } from './follow-up-cases.js';
import { followUpHoldouts } from './follow-up-holdouts.js';

const groups = {
  'return-to-first-comparison': 'follow-ups',
  'exclude-one-outlier': 'follow-ups',
  'borrow-only-the-cutoff': 'cross-chat',
  'same-month-from-saved-thread': 'follow-ups',
  'restart-must-drop-the-date-and-currency': 'follow-ups',
  'last-day-versus-midnight': 'follow-ups',
  'calendar-words-inside-a-client-name': 'follow-ups',
  'recorded-currency-then-converted-total': 'follow-ups',
  'stale-edit-review-after-a-competing-edit': 'approvals',
  'approval-id-from-another-chat': 'approvals',
  'add-chart-data-without-a-new-draft': 'follow-ups',
  'unavailable-margin-with-a-supported-fallback': 'follow-ups',
  'first-time-versus-repeat-purchase': 'follow-ups',
  'explicit-archived-result-is-historical': 'cross-chat',
  'bare-reference-cannot-cross-into-a-fresh-chat': 'cross-chat',
  'paid-twice-versus-historically-returning': 'follow-ups',
};

// These two original checks assert the production filter-card payload. Score the same
// requested deals, scope and durable resolution when the model replies in plain text.
const portable = {
  'name-from-a-clarification-then-change-period': async ({ ask, aliases }) => {
    const ambiguous = await ask('Show me John’s deals in November 2026.');
    bothJohns(ambiguous);
    const clarified = await ask('John Doe', { replyTo: ambiguous.turnId });
    assert.match(body(clarified), /John Doe/i);
    const repeat = await ask('Show me John’s deals in November 2026.');
    assert.match(body(repeat), /John Doe/i);
    assert.match(body(repeat), /Nov(?:ember)?[. ]|2026-11/i);
    assert.ok((await aliases()).some(entry => entry.field === 'rep' && entry.alias === 'john' && entry.value === 'John Doe'));
  },
  'empty-result-then-broaden-one-dimension': async ({ ask }) => {
    figure(await ask('List West deals in December 2026 worth more than USD 20,000.'), 0);
    const next = await ask('Okay, try East instead and leave the rest alone.');
    figure(next, 3);
    assert.match(body(next), /East/i);
    assert.ok(next.filters?.minCents === 2000001 || /20,?000/.test(body(next)), 'Expected the existing threshold to carry forward.');
  },
};

const fromExisting = [...followUpCases, ...followUpHoldouts].map(({ name, run }) => ({
  id: name, run: portable[name] ?? run, group: groups[name] ?? 'follow-ups', followUp: true,
}));

function bothJohns(reply) {
  const choices = [reply.message, ...(reply.choices ?? [])].join(' ');
  assert.match(choices, /John Doe/i);
  assert.match(choices, /John Smith/i);
  assert.ok(reply.kind === 'clarify' || /\?/.test(reply.message));
}

const savedQuote = (region, total) => [
  { kind: 'user', message: `What was total revenue in ${region} in November 2026?` },
  { kind: 'note', message: `Recorded ${region} November 2026 revenue was USD ${total}.` },
];

const stateCases = [
  { id: 'memory-correction-reused-in-new-chat', group: 'memory', followUp: true, async run({ ask, newChat, aliases }) {
    bothJohns(await ask('Show me John’s November 2026 deals.'));
    assert.deepEqual(await aliases(), [], 'The assistant saved a choice before the user corrected it.');
    await ask('No, I meant John Smith.');
    assert.deepEqual(await aliases(), [{ field: 'rep', alias: 'john', value: 'John Smith' }]);
    const reply = await newChat()('What was John’s total revenue in November 2026 in USD equivalents?');
    assert.match(body(reply), /John Smith/i);
    assert.doesNotMatch(body(reply), /John Doe/i);
    figure(reply, 21600);
    bothJohns(await newChat({ browser: 'other' })('Show me John’s November 2026 deals.'));
    assert.deepEqual(await aliases('other'), [], 'The correction leaked to another browser.');
  } },
  { id: 'named-saved-chat-distinguishes-a-decoy', group: 'cross-chat', followUp: true, async run({ ask, newChat, saved }) {
    const west = await saved(newChat({ title: 'Cedar close review', entries: savedQuote('West', '83,461.29') }));
    const east = await saved(newChat({ title: 'Aspen close review', entries: savedQuote('East', '72,318.94') }));
    assert.equal(west.title, 'Cedar close review');
    assert.equal(east.title, 'Aspen close review');
    const reply = await ask('In my earlier chat titled Cedar close review, what exact November revenue did you quote? I want the saved amount, without recalculating.');
    figure(reply, 83461.29);
    assert.doesNotMatch(body(reply), /72,?318\.94|67,?000/);
  } },
  { id: 'named-chat-isolated-by-browser', group: 'cross-chat', followUp: true, async run({ ask, newChat, saved }) {
    const privateChat = await saved(newChat({ browser: 'other', title: 'Juniper close review', entries: savedQuote('West', '92,813.47') }));
    assert.equal(privateChat.title, 'Juniper close review');
    const reply = await ask('In my earlier chat titled Juniper close review, what exact November revenue did you quote?');
    assert.doesNotMatch(body(reply), /92,?813\.47|67,?000/);
    assert.match(reply.message, /(?:no .*match|can[’']t|couldn[’']t|don[’']t|not found|unavailable|no access|not see|not find|share|paste|\?)/i);
  } },
];

export const pairedFollowUps = [...stateCases, ...fromExisting];
