import { PGlite } from '@electric-sql/pglite';
import { initializeDatabase } from '../server/database.ts';
import { createApp as serveSphere } from '../server/http.ts';
import { openStore as createStore } from '../server/store.ts';

const databases = new Map();

async function startDatabase(filename) {
  const client = new PGlite(filename === ':memory:' ? undefined : filename);
  try {
    await initializeDatabase(client);
    await client.exec('SET search_path TO sphere, pg_catalog');
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}

export async function fixtureDatabase(filename = ':memory:') {
  if (filename === ':memory:') return startDatabase(filename);

  let entry = databases.get(filename);
  if (!entry) {
    entry = { opening: startDatabase(filename), users: 0 };
    databases.set(filename, entry);
  }
  entry.users++;
  let client;
  try {
    client = await entry.opening;
  } catch (error) {
    databases.delete(filename);
    throw error;
  }
  return {
    query: (...args) => client.query(...args),
    exec: (...args) => client.exec(...args),
    transaction: run => client.transaction(run),
    async close() {
      if (--entry.users > 0) return;
      await client.close();
      databases.delete(filename);
    },
  };
}

export async function openStore(filename) {
  return createStore(await fixtureDatabase(filename));
}

const fixtureRouting = () => ({ route: 'deterministic' });

const fixtureMemory = request => request.schemaName === 'memory_learn_binding' ? { remember: true } :
  { lookup: null, selected: [], changes: [], response: 'continue' };

export async function createApp({ filename, routingModel = fixtureRouting, memoryModel = fixtureMemory, ...options } = {}) {
  const provider = options.model;
  const model = provider && (request => request.schemaName === 'request_route' && routingModel ? routingModel(request)
    : request.schemaName.startsWith('memory_') && memoryModel ? memoryModel(request) : provider(request));
  return serveSphere({ ...options, model, modelCallsPerMinute: options.modelCallsPerMinute ??
    (routingModel === fixtureRouting ? 500 : undefined), database: await fixtureDatabase(filename) });
}
