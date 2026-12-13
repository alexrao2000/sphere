import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { endpoint, langfuseAuthorization, langfuseTransport } from './otel.js';

async function observationPage(url, authorization) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, { headers: { authorization }, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (response.ok) return response.json();
    await response.body?.cancel();
    if (response.status !== 429 || attempt === 2) {
      throw new Error(`Langfuse trace readback failed (HTTP ${response.status}).`);
    }
    const retryAfter = response.headers.get('retry-after');
    const wait = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : 2000;
    await delay(Math.min(wait, 30000));
  }
}

const observationKey = (traceId, spanId) => `${traceId}:${spanId}`;

export async function backfillChatTraces(filename, config) {
  const text = await readFile(filename, 'utf8');
  const traces = new Map();
  for (const line of text.split('\n').filter(line => line.trim())) {
    for (const { resource, scopeSpans } of JSON.parse(line).resourceSpans) {
      for (const { scope, spans } of scopeSpans) {
        if (scope.name !== 'salesroom') continue;
        for (const span of spans) {
          if (!span.attributes?.some(attribute => attribute.key === 'langfuse.observation.type')) continue;
          if (!traces.has(span.traceId)) traces.set(span.traceId, new Map());
          traces.get(span.traceId).set(span.spanId, { resource, scope, span });
        }
      }
    }
  }
  const chats = [...traces.values()].filter(spans => [...spans.values()].some(({ span }) => span.name === 'salesroom.chat'));
  if (!chats.length) return { traces: 0, uploaded: 0 };

  const observations = new Map();
  let earliest = Infinity, latest = -Infinity;
  for (const spans of chats) {
    for (const entry of spans.values()) {
      const { span } = entry;
      observations.set(observationKey(span.traceId, span.spanId), entry);
      const time = Number(BigInt(span.startTimeUnixNano) / 1_000_000n);
      earliest = Math.min(earliest, time);
      latest = Math.max(latest, time);
    }
  }
  const authorization = langfuseAuthorization(config);
  async function readSeen() {
    const url = new URL(endpoint(config.url, '/api/public/v2/observations'));
    url.search = new URLSearchParams({
      fields: 'core', limit: '1000',
      fromStartTime: new Date(earliest).toISOString(), toStartTime: new Date(latest + 1).toISOString(),
    });
    const seen = new Set();
    while (true) {
      const { data, meta } = await observationPage(url, authorization);
      for (const { traceId, id } of data) {
        const key = observationKey(traceId, id);
        if (observations.has(key)) seen.add(key);
      }
      if (!meta?.cursor || seen.size === observations.size) return seen;
      url.searchParams.set('cursor', meta.cursor);
    }
  }

  let seen = await readSeen();
  const missing = [...observations].filter(([key]) => !seen.has(key)).map(([, entry]) => entry);
  if (missing.length) {
    const upload = langfuseTransport(config);
    for (let offset = 0; offset < missing.length; offset += 100) {
      const resourceSpans = missing.slice(offset, offset + 100)
        .map(({ resource, scope, span }) => ({ resource, scopeSpans: [{ scope, spans: [span] }] }));
      await upload(JSON.stringify({ resourceSpans }));
    }
    const deadline = Date.now() + 30_000;
    do {
      await delay(1000);
      seen = await readSeen();
    } while (seen.size < observations.size && Date.now() < deadline);
  }
  if (seen.size < observations.size) throw new Error(`Verified ${seen.size} of ${observations.size} observations in Langfuse.`);
  return { traces: chats.length, uploaded: missing.length };
}
