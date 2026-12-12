import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createAgent } from './agent.js';
import { createSeed } from './seed.js';
import { openStore } from './store.js';
import { currencies, parseCents, rates, regions } from './sales.js';
import { noTelemetry } from './telemetry/index.js';
import { createSimulator } from './simulator.js';
import { marketByName, markets } from '../shared/markets.js';
import { validChatFiles } from '../shared/chat-files.js';

const paths = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/chat', ['index.html', 'text/html; charset=utf-8']],
  ['/transactions/new', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/atmosphere.js', ['atmosphere.js', 'text/javascript; charset=utf-8']],
  ['/globe.js', ['globe.js', 'text/javascript; charset=utf-8']],
  ['/earth-renderer.js', ['earth-renderer.js', 'text/javascript; charset=utf-8']],
  ['/regions.js', ['regions.js', 'text/javascript; charset=utf-8']],
  ['/context-drag.js', ['context-drag.js', 'text/javascript; charset=utf-8']],
  ['/tour.js', ['tour.js', 'text/javascript; charset=utf-8']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript; charset=utf-8']],
  ['/chart.js', ['chart.js', 'text/javascript; charset=utf-8']],
  ['/chart-data.js', ['../shared/chart-data.js', 'text/javascript; charset=utf-8']],
  ['/money.js', ['../shared/money.js', 'text/javascript; charset=utf-8']],
  ['/markets.js', ['../shared/markets.js', 'text/javascript; charset=utf-8']],
  ['/shared/markets.js', ['../shared/markets.js', 'text/javascript; charset=utf-8']],
  ['/country-locations.js', ['../shared/country-locations.js', 'text/javascript; charset=utf-8']],
  ['/shared/country-locations.js', ['../shared/country-locations.js', 'text/javascript; charset=utf-8']],
  ['/geography.js', ['../shared/geography.js', 'text/javascript; charset=utf-8']],
  ['/shared/geography.js', ['../shared/geography.js', 'text/javascript; charset=utf-8']],
  ['/filters.js', ['../shared/filters.js', 'text/javascript; charset=utf-8']],
  ['/transactions.js', ['transactions.js', 'text/javascript; charset=utf-8']],
  ['/chat.js', ['chat.js', 'text/javascript; charset=utf-8']],
  ['/chat-composer.js', ['chat-composer.js', 'text/javascript; charset=utf-8']],
  ['/chat-files.js', ['../shared/chat-files.js', 'text/javascript; charset=utf-8']],
  ['/chat-conversation.js', ['../shared/chat-conversation.js', 'text/javascript; charset=utf-8']],
  ['/chat-layout.js', ['chat-layout.js', 'text/javascript; charset=utf-8']],
  ['/chat-stream.js', ['chat-stream.js', 'text/javascript; charset=utf-8']],
  ['/markdown-it.js', ['../node_modules/markdown-it/dist/browser/markdown-it.umd.min.js', 'text/javascript; charset=utf-8']],
  ['/ui.js', ['ui.js', 'text/javascript; charset=utf-8']],
  ['/tooltips.js', ['tooltips.js', 'text/javascript; charset=utf-8']],
  ['/searchable-select.js', ['searchable-select.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/atmosphere.css', ['atmosphere.css', 'text/css; charset=utf-8']],
  ['/controls.css', ['controls.css', 'text/css; charset=utf-8']],
  ['/icon.png', ['icon.png', 'image/png']],
  ['/blue-marble.jpg', ['blue-marble.jpg', 'image/jpeg']],
  ['/starfield.jpg', ['starfield.jpg', 'image/jpeg']],
]);

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(res, status, body) {
  res.writeHead(status, { ...securityHeaders, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req, limit = 8192) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new RequestError(415, 'Send an application/json request.');
  }
  if (Number(req.headers['content-length']) > limit) throw new RequestError(413, 'Request is too large.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) {
      req.resume();
      throw new RequestError(413, 'Request is too large.');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError(400, 'Send a valid JSON object.');
  }
}

function streamEvent(response, name, value) {
  if (!response.destroyed) response.write(`event: ${name}\ndata: ${JSON.stringify(value)}\n\n`);
}

async function streamChat(response, handle) {
  response.writeHead(200, {
    ...securityHeaders, 'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no',
  });
  streamEvent(response, 'status', { message: 'Interpreting…' });
  try {
    const reply = await handle();
    streamEvent(response, 'interpretation', {
      confidence: reply.confidence, filters: reply.filters, trace: reply.trace,
      markdown: Boolean(reply.markdown), tool: reply.tool,
    });
    const characters = Array.from(reply.markdown ?? reply.message);
    for (let index = 0; index < characters.length; index += 22) {
      streamEvent(response, 'delta', { text: characters.slice(index, index + 22).join('') });
    }
    streamEvent(response, 'done', reply);
  } catch (error) {
    console.error(error);
    streamEvent(response, 'failed', { error: 'The assistant could not complete that request.' });
  } finally {
    response.end();
  }
}

function validateTransaction(body, store, now) {
  const customer = typeof body.customer === 'string' ? body.customer.trim() : '';
  if (typeof body.id !== 'string' || !uuid.test(body.id)) throw new RequestError(400, 'A valid transaction ID is required.');
  if (!customer || customer.length > 80 || /[\u0000-\u001f\u007f]/.test(customer)) {
    throw new RequestError(400, 'Enter a customer name of 1–80 characters.');
  }
  const amountCents = parseCents(body.amount);
  if (!amountCents) throw new RequestError(400, 'Enter an amount from 0.01 to 10,000,000 with up to two decimal places.');
  if (!currencies.includes(body.currency)) throw new RequestError(400, 'Choose a supported currency.');
  if (!regions.includes(body.region)) throw new RequestError(400, 'Choose a region.');
  if (!store.catalog().reps.some(rep => rep.name === body.rep)) throw new RequestError(400, 'Choose a sales representative.');
  const country = body.country ?? null;
  if (country !== null && country !== '' && !marketByName.has(country)) throw new RequestError(400, 'Choose a supported country.');
  return { id: body.id, customer, amountCents, currency: body.currency, region: body.region, rep: body.rep, country, date: now.toISOString() };
}

export async function createApp({
  filename = ':memory:', model = null, clock = () => new Date(), onSeed = () => {}, telemetry = noTelemetry, simulationDelay,
} = {}) {
  const store = openStore(filename);
  try {
    if (!store.seedSource()) {
      onSeed();
      await telemetry.run('seed', async record => {
        const seed = await createSeed(model, clock());
        store.seed(seed);
        record({ count: seed.rows.length });
      });
    }
  } catch (error) {
    store.close();
    throw error;
  }

  const clients = new Set();
  const agent = createAgent({ store, model, clock });
  const simulator = createSimulator({
    sample: () => store.snapshot(clock()).transactions,
    submit: body => recordSale(body, 'simulator'),
    delay: simulationDelay,
  });
  const snapshot = () => ({ ...store.snapshot(clock()), simulationRunning: simulator.running });

  function update() {
    const frame = `event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`;
    for (const client of clients) {
      if (client.writableLength > 256_000) client.destroy();
      else client.write(frame);
    }
  }

  function recordSale(body, source) {
    return telemetry.run('transaction', record => {
      const transaction = validateTransaction(body, store, clock());
      const result = store.add(transaction);
      if (result.conflict) throw new RequestError(409, 'That transaction ID was used for a different sale.');
      if (!result.duplicate) update();
      record({ source, duplicate: result.duplicate, drift: Boolean(result.insight) });
      return result;
    });
  }

  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (req.method === 'GET' && path === '/api/catalog') {
        return json(res, 200, { ...store.catalog(), currencies, regions, rates, countries: markets.map(market => market.name) });
      }
      if (req.method === 'GET' && path === '/api/snapshot') return json(res, 200, snapshot());
      if (req.method === 'GET' && path === '/api/events') {
        const frame = `retry: 1000\nevent: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`;
        res.writeHead(200, {
          ...securityHeaders,
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          'x-accel-buffering': 'no',
          connection: 'keep-alive',
        });
        res.on('close', () => clients.delete(res));
        clients.add(res);
        res.write(frame);
        return;
      }
      if (req.method === 'POST' && path === '/api/transactions') {
        const result = await recordSale(await readJson(req), 'form');
        return json(res, result.duplicate ? 200 : 201, result);
      }
      if (req.method === 'POST' && path === '/api/simulation') {
        const { running } = await readJson(req);
        if (typeof running !== 'boolean') throw new RequestError(400, 'Set running to true or false.');
        if (simulator.setRunning(running)) update();
        return json(res, 200, { running: simulator.running });
      }
      if (req.method === 'POST' && path === '/api/chat') {
        const { scope, message, replyTo, conversationId, files = [] } = await readJson(req, 98_304);
        if (typeof scope !== 'string' || !uuid.test(scope) || typeof message !== 'string' ||
            !message.trim() || message.length > 500 ||
            (replyTo !== undefined && (typeof replyTo !== 'string' || !uuid.test(replyTo))) ||
            (conversationId !== undefined && (typeof conversationId !== 'string' || !uuid.test(conversationId)))) {
          throw new RequestError(400, 'Send a browser ID and a message of 1–500 characters.');
        }
        if (!validChatFiles(files)) throw new RequestError(400, 'Attach up to three small text or data files.');
        const answer = () => telemetry.run('chat', async (record, traceId) => {
          const startedAt = performance.now();
          const reply = await agent.ask(scope, message.trim(), replyTo, conversationId, files);
          const durationMs = Math.round(performance.now() - startedAt);
          record({
            outcome: reply.kind, confidence: reply.confidence, tool: reply.tool,
            attachmentCount: files.length, followUp: Boolean(replyTo), learned: Boolean(reply.learned),
            route: reply.trace?.route,
          });
          if (!reply.trace) return reply;
          return { ...reply, trace: { ...reply.trace, durationMs, ...(traceId && { id: traceId }) } };
        });
        if (req.headers.accept?.includes('text/event-stream')) return await streamChat(res, answer);
        return json(res, 200, await answer());
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && paths.has(path)) {
        const [file, contentType] = paths.get(path);
        const content = await readFile(new URL(`../public/${file}`, import.meta.url));
        res.writeHead(200, { ...securityHeaders, 'content-type': contentType, 'cache-control': 'no-cache' });
        return res.end(req.method === 'HEAD' ? undefined : content);
      }
      return json(res, 404, { error: 'Page not found.' });
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof RequestError) return json(res, error.status, { error: error.message });
      console.error(error);
      if (res.headersSent) return res.destroy();
      return json(res, 500, { error: 'Something went wrong. Please try again.' });
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (client.writableLength > 256_000) client.destroy();
      else if (!client.writableNeedDrain) client.write(': heartbeat\n\n');
    }
  }, 15000).unref();

  return {
    server,
    async close() {
      clearInterval(heartbeat);
      simulator.setRunning(false);
      for (const client of clients) client.end();
      if (server.listening) {
        await new Promise(resolve => {
          server.close(resolve);
          server.closeAllConnections();
        });
      }
      store.close();
    },
  };
}
