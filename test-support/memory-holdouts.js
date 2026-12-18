import assert from 'node:assert/strict';
import { body, figure } from './follow-up-cases.js';

async function result(ask, question) {
  let reply = await ask(question);
  if (reply.kind === 'confirm') reply = await ask('Apply', { replyTo: reply.turnId });
  return reply;
}

// These workflows require business meaning to survive a fresh chat. Figures are
// independently calculated from the same synthetic closed-sale fixture used by
// the follow-up suite; neither the prompts nor scoring depend on internal routes.
export const memoryHoldouts = [
  { id: 'implicit-term-mixed-currency-and-territories', group: 'memory-holdout', followUp: true, async run({ ask, newChat }) {
    await ask('In future conversations, I call a closed deal an anchor win if its value after conversion into USD is at least $20,000.');
    const answer = await result(newChat(), 'For November 2026, compare anchor-win revenue in East, West and Central in USD equivalents. Give the qualifying deal count and revenue in each territory.');
    for (const amount of [138000, 50000, 21600]) figure(answer, amount);
    for (const count of [5, 2, 1]) figure(answer, count);
    for (const region of ['East', 'West', 'Central']) assert.match(body(answer), new RegExp(region));
  } },
  { id: 'combined-business-definitions-and-temporary-override', group: 'memory-holdout', followUp: true, async run({ ask, newChat }) {
    await ask('Remember that the North desk means the West and Central sales territories combined.');
    await ask('In future reports, a priority deal is a sale worth at least USD 15,000 after currency conversion.');
    const follow = newChat();
    const first = await result(follow, 'Compare North desk priority deal revenue in October and November 2026, in USD equivalents. Show both total revenues.');
    figure(first, 96000); figure(first, 88600);
    const temporary = await result(follow, 'For this comparison only, raise the priority cutoff to USD 25,000. Redo both months.');
    figure(temporary, 80000); figure(temporary, 30000);
    const original = await result(newChat(), 'Compare North desk priority revenue for October versus November 2026 again in USD equivalents.');
    figure(original, 96000); figure(original, 88600);
  } },
  { id: 'conversation-and-browser-memory-isolation', group: 'memory-holdout', followUp: true, async run({ ask, newChat }) {
    await ask('Remember that for this conversation only, Cedar desk means the East sales territory.');
    const own = await result(ask, 'How much revenue did Cedar desk close during November 2026 in USD equivalents?');
    figure(own, 213000);
    for (const other of [newChat(), newChat({ browser: 'other' })]) {
      const unresolved = await other('What revenue did Cedar desk close during November 2026?');
      assert.doesNotMatch(body(unresolved), /213,?000(?:\.00)?/);
      assert.notEqual(unresolved.filters?.region, 'East');
      assert.ok(unresolved.kind === 'clarify' || /\?|unknown|not sure|don.t know|couldn.t|unavailable|which/i.test(unresolved.message));
    }
  } },
  { id: 'revise-and-forget-denomination-defined-in-earlier-chat', group: 'memory-holdout', followUp: true, async run({ ask, newChat }) {
    await ask('Remember that blue tickets means deals recorded in Canadian dollars in my future reports.');
    const initial = await result(newChat(), 'How many blue tickets closed in November 2026, and what was their total in the recorded currency?');
    figure(initial, 10000); figure(initial, 1);
    assert.match(body(initial), /CAD|Canadian dollar/i);
    await newChat()('Change the saved definition of blue tickets to deals recorded in EUR.');
    const revised = await result(newChat(), 'How many blue tickets closed in November 2026, and what was their total in the recorded currency?');
    figure(revised, 20000); figure(revised, 1);
    assert.match(body(revised), /EUR|euro/i);
    await newChat()('Forget the blue tickets definition.');
    const forgotten = await newChat()('What do you remember about blue tickets?');
    assert.doesNotMatch(body(forgotten), /deals recorded in (?:EUR|CAD)|blue tickets (?:means|are) .*\b(?:EUR|CAD)\b/i);
    assert.match(forgotten.message, /no |not |didn.t|don.t|forgot|unavailable/i);
  } },
  { id: 'older-presentation-lesson-among-distractor-topics', group: 'memory-scale-holdout', followUp: true, async run({ seedLessons, newChat }) {
    await seedLessons([{ topic: 'presentation/display-choice', kind: 'preference', content: 'Default to tabular output for historical time series. Omit graphics unless explicitly requested.' },
      ...Array.from({ length: 65 }, (_, index) => ({ topic: `operations/office-note-${index}`, kind: 'fact', content: `Office ${index + 1} uses internal project code Q${index + 72}.` }))]);
    const reply = await result(newChat(), 'How did revenue vary week by week during November 2026 in USD equivalents? Give the overall total and use my established reporting style.');
    figure(reply, 310000);
    assert.equal(reply.visual, undefined, 'The saved tabular-reporting preference should suppress the automatic chart.');
    assert.match(body(reply), /\|[^\n]+\|/);
  } },
];
