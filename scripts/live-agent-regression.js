import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, openStore } from '../test-support/database.js';
import { configuredModel } from '../server/model.ts';
import { publishRegression, regressionConfigured } from '../server/telemetry/regression.ts';
import { scenario } from '../test-support/scenario.ts';
import { compositionSeed } from '../test-support/composition-cases.js';
import { liveAgentCases } from '../test-support/live-agent-cases.js';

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
  let calls = 0, routingCalls = 0, memoryCalls = 0;
  const providerModel = configuredModel();
  const options = {
    clock: () => new Date('2026-12-10T18:00:00Z'),
    routingModel: request => { routingCalls += 1; return providerModel(request); },
    memoryModel: request => { memoryCalls += 1; return providerModel(request); },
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
    const cases = liveAgentCases(snapshot, () => calls);
    const checks = selected ? cases.filter(check => check.name.toLowerCase().includes(selected)) : cases;
    if (!checks.length) throw new Error('No live eval case matched the requested name.');
    if (checks.some(check => check.composition)) {
      compositionDir = await mkdtemp(join(tmpdir(), 'sphere-composition-'));
      compositionFilename = join(compositionDir, 'sales.pg');
      const store = await openStore(compositionFilename);
      try { await store.seed(compositionSeed()); } finally { await store.close(); }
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
      const priorCalls = calls, priorRoutingCalls = routingCalls, priorMemoryCalls = memoryCalls;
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
      console.log(JSON.stringify({ ...result, provider, modelCalls: calls - priorCalls + routingCalls - priorRoutingCalls + memoryCalls - priorMemoryCalls, routingCalls: routingCalls - priorRoutingCalls, memoryCalls: memoryCalls - priorMemoryCalls, planningCalls: calls - priorCalls, ...detail }));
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
