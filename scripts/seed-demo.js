import { connectPostgres } from '../server/database.js';
import { createSeed } from '../server/seed.js';
import { openStore } from '../server/store.js';
import { scenario } from '../test-support/scenario.js';

const store = openStore(connectPostgres());
try {
  const seed = await createSeed(async () => scenario, new Date());
  await store.seed({ ...seed, source: 'demo-fixture' });
  console.log('Sphere demo database is ready.');
} finally {
  await store.close();
}
