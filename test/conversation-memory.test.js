import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createApp } from '../test-support/database.js';
import { scenario } from '../test-support/scenario.js';

const user = message => ({ kind: 'user', message });
const julie = message => ({ kind: 'note', message });

test('agent evaluation reads recent and older turns without importing context from an unrelated chat', async t => {
  const requests = [];
  const lookUp = (scope, query, conversationId = null, messageIndex = null, offset = null) => ({
    status: 'needs_context', message: null, historyLookup: { scope, query, conversationId, before: null, messageIndex, offset },
  });
  const reply = message => ({ status: 'answer', message });
  const active = randomUUID(), prior = randomUUID(), empty = randomUUID(), foreign = randomUUID(), competing = randomUUID();
  const app = await createApp({ model: async ({ schemaName, input, schema, instructions }) => {
    if (schemaName === 'sales_scenario') return scenario;
    requests.push({ input, scopes: schema.properties.historyLookup?.properties.scope.enum });
    const retrieved = input.historyResults?.at(-1);
    if (input.query === 'What was the latest finding again?') {
      assert.match(input.recentConversation.messages.at(-1).text, /six groups/);
      assert.match(input.recentConversation.messages.at(-1).text, /Total revenue: USD 12345\.00/);
      return reply('We found an early lift across six groups.');
    }
    if (input.query === 'What threshold did I define at the start?') {
      assert.ok(input.recentConversation.nextBefore > 0);
      if (!retrieved) return lookUp('this_chat', 'margin threshold');
      assert.equal(retrieved.status, 'found');
      assert.match(JSON.stringify(retrieved.matches), /20 percent/);
      return reply('You set the margin threshold at 20 percent.');
    }
    if (input.query === 'What was the final note at the start of this chat?') {
      if (!retrieved) return lookUp('this_chat', 'margin threshold');
      if (retrieved.matches) {
        const note = retrieved.matches.find(match => match.role === 'julie');
        return lookUp('this_chat', '', note.conversationId, note.index, 1000);
      }
      assert.match(retrieved.text, /Review again in February/);
      assert.equal(retrieved.nextOffset, null);
      assert.equal(schema.properties.historyLookup, undefined);
      return reply('We planned to review it again in February.');
    }
    if (input.query === 'What came out of the previous chat about Fjord allocation?') {
      if (!retrieved) return lookUp('saved_chats', 'Fjord allocation');
      assert.equal(retrieved.status, 'found');
      assert.match(JSON.stringify(retrieved.matches), /Keep the largest accounts together/);
      return reply('We decided to keep the largest accounts together.');
    }
    if (input.query === 'What are the other 4 groups?') {
      const previous = input.recentConversation?.messages.at(-1).text;
      if (previous) {
        assert.match(previous, /West customers.*East reps/);
        assert.match(instructions, /name the choices/);
        return { status: 'needs_context', message: 'Do you mean the West customers or the East reps?' };
      }
      if (!retrieved) return lookUp('saved_chats', 'Fjord allocation', prior);
      assert.equal(retrieved.status, 'outside_scope');
      return { status: 'needs_context', message: 'Which groups are you referring to?' };
    }
    if (!retrieved) return lookUp('saved_chats', 'Fjord allocation', foreign);
    assert.equal(retrieved.status, 'no_match');
    return reply('I couldn’t find that earlier chat.');
  } });
  t.after(() => app.close());
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const post = (path, body, cookie) => fetch(url + path, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(cookie && { cookie }) }, body: JSON.stringify(body),
  });
  const thread = (id, entries) => ({ id, entries, greeting: 'Hello', draft: [], latestChoice: null, updatedAt: Date.now() });
  const open = async (id, threads) => {
    const response = await post('/api/chat/history', { active: id, threads });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  await open(foreign, [thread(foreign, [user('Discuss Fjord allocation'), julie('A different session’s private figures.')])]);
  const cookie = await open(active, [
    thread(prior, [user('Discuss Fjord allocation'), julie('Keep the largest accounts together.')]),
    thread(competing, [user('Compare the two allocations.'), julie('We showed two of six West customers and two of six East reps.')]),
    thread(active, [user('I’m setting a margin threshold.'),
      julie(`The margin threshold is 20 percent. ${'We checked the baseline. '.repeat(48)}Review again in February.`),
      user('What about East?'), julie('We reviewed East.'), user('And Central?'), julie('Central grew.'),
      user('What was the latest finding?'), { ...julie('We found an early lift across six groups.'),
        report: { metric: 'revenue', currency: 'USD', cents: 1234500 }, trace: { id: 'private-trace-id' } }]),
  ]);
  const ask = async (conversationId, message, expected) => {
    const response = await post('/api/chat', { conversationId, message }, cookie);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).message, expected);
  };
  await ask(active, 'What was the latest finding again?', 'We found an early lift across six groups.');
  await ask(active, 'What threshold did I define at the start?', 'You set the margin threshold at 20 percent.');
  await ask(active, 'What was the final note at the start of this chat?', 'We planned to review it again in February.');
  await ask(empty, 'What came out of the previous chat about Fjord allocation?', 'We decided to keep the largest accounts together.');
  await ask(empty, 'What are the other 4 groups?', 'Which groups are you referring to?');
  await ask(competing, 'What are the other 4 groups?', 'Do you mean the West customers or the East reps?');
  await ask(empty, 'Can you check a previous conversation for a particular note?', 'I couldn’t find that earlier chat.');
  assert.deepEqual(requests.filter(({ input }) => input.query === 'What are the other 4 groups?' && !input.recentConversation).map(({ scopes }) => scopes),
    [['this_chat'], ['this_chat']]);
  assert.doesNotMatch(JSON.stringify(requests), /private-trace-id|different session’s private figures/);
});
