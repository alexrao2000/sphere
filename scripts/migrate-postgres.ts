import { connectPostgres, initializeDatabase } from '../server/database.ts';

const database = connectPostgres();
try {
  await initializeDatabase(database);
  console.log('Sphere PostgreSQL schema is ready.');
} finally {
  await database.close();
}
