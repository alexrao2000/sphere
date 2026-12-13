import { connectPostgres, initializeDatabase } from '../server/database.ts';
import { importSqlite } from '../server/import-sqlite.ts';

const filename = process.argv[2];
if (!filename) throw new Error('Use npm run db:import-sqlite -- /path/to/salesroom.sqlite.');

const database = connectPostgres();
try {
  await initializeDatabase(database);
  const imported = await importSqlite(filename, database);
  console.log('Imported Sphere data into PostgreSQL:', imported);
} finally {
  await database.close();
}
