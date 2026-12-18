import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, openStore } from '../test-support/database.js';
import { configuredModel } from '../server/model.ts';
import { followUpCases, followUpNow, followUpSeed } from '../test-support/follow-up-cases.js';
import { followUpHoldouts } from '../test-support/follow-up-holdouts.js';

const provider = configuredModel();
if (!provider) throw new Error('Configure a provider before running the live follow-up suite.');
const selected = process.argv.slice(2);
const checks = [...followUpCases, ...followUpHoldouts].filter(({ name }) => !selected.length || selected.some(value => name.includes(value)));
if (!checks.length) throw new Error('No follow-up case matched.');

async function runCase({ name, run }) {
  const started = performance.now();
  const folder = await mkdtemp(join(tmpdir(), 'sphere-followup-'));
  const filename = join(folder, 'fixture.pg');
  const store = await openStore(filename);
  try { await store.seed(followUpSeed()); } finally { await store.close(); }
  let app;
  const turns = [];
  const modelCalls = [];
  try {
    app = await createApp({ filename, clock: () => new Date(followUpNow), routingModel: null, memoryModel: null, model: async request => {
      const result = await provider(request);
      modelCalls.push({ stage: request.schemaName, action: result.action ?? result.status ?? null,
        ...(process.env.SPHERE_DEBUG_EVAL === '1' && { query: request.input.query ?? request.input.question, result }) });
      return result;
    } });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const threads = new Map();
    let cookie;
    async function exchange(path, method = 'GET', data) {
      const response = await fetch(base + path, { method, body: data && JSON.stringify(data),
        headers: { 'content-type': 'application/json', ...(cookie && { cookie }) }, signal: AbortSignal.timeout(70_000) });
      if (!cookie) cookie = response.headers.get('set-cookie')?.split(';')[0];
      const result = await response.json();
      assert.equal(response.status, 200, `${method} ${path}: ${JSON.stringify(result)}`);
      return result;
    }
    await exchange('/api/chat/history', 'POST', {});
    function newChat() {
      const id = randomUUID();
      const thread = { id, greeting: 'Hello', draft: [], entries: [], latestChoice: null, updatedAt: Date.now() };
      threads.set(id, { thread, revision: 0 });
      const ask = async (message, options) => {
        const response = await exchange('/api/chat', 'POST', { conversationId: id, message, ...options });
        thread.entries.push({ kind: 'user', message }, response);
        if (response.draftUpdate) {
          const draft = thread.entries.findLast(entry => entry.tool === 'open_transaction_form');
          if (draft) Object.assign(draft.values, response.draftUpdate);
        }
        thread.updatedAt = Date.now();
        const stored = threads.get(id);
        const { revision } = await exchange('/api/chat/history', 'PUT', { thread, revision: stored.revision });
        stored.revision = revision;
        turns.push({ message, reply: response.markdown ?? response.message, route: response.trace?.route });
        return response;
      };
      ask.threadId = id;
      return ask;
    }
    const ask = newChat();
    await run({ ask, newChat, snapshot: () => exchange('/api/snapshot'),
      saved: async (chat = ask) => (await exchange('/api/chat/history')).threads.find(thread => thread.id === chat.threadId),
      exchange });
    console.log(JSON.stringify({ name, passed: true, modelCalls: modelCalls.length, durationMs: Math.round(performance.now() - started) }));
  } catch (error) {
    process.exitCode = 1;
    console.log(JSON.stringify({ name, passed: false, error: error.message, modelCalls, turns }));
  } finally {
    await app?.close();
    await rm(folder, { recursive: true, force: true });
  }
}

const parallel = 4;
for (let index = 0; index < checks.length; index += parallel) await Promise.all(checks.slice(index, index + parallel).map(runCase));
