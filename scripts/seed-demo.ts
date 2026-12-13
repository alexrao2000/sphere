import { connectPostgres } from '../server/database.ts';
import { createSeed } from '../server/seed.ts';
import { openStore } from '../server/store.ts';
import { scenario } from '../test-support/scenario.ts';

const store = openStore(connectPostgres());
try {
  const seed = await createSeed(async () => scenario, new Date());
  await store.seed({ ...seed, source: 'demo-fixture' });
  console.log('Sphere demo database is ready.');
} finally {
  await store.close();
}
