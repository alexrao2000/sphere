import { connectPostgres, initializeDatabase } from '../server/database.js';

const database = connectPostgres();
try {
  await initializeDatabase(database);
  console.log('Sphere PostgreSQL schema is ready.');
} finally {
  await database.close();
}
