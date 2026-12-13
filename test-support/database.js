import { PGlite } from '@electric-sql/pglite';
import { initializeDatabase } from '../server/database.js';
import { createApp as serveSphere } from '../server/http.js';
import { openStore as createStore } from '../server/store.js';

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

export async function createApp({ filename, ...options } = {}) {
  return serveSphere({ ...options, database: await fixtureDatabase(filename) });
}
