import { readFile } from 'node:fs/promises';
import { Pool, types } from 'pg';

export type SqlParameter = string | number | boolean | Date | Buffer | null | undefined;
export interface SqlConnection {
  query<Row extends object = Record<string, unknown>>(text: string, values?: SqlParameter[]): Promise<{ rows: Row[] }>;
  exec?(text: string): Promise<unknown>;
}
export interface Database extends SqlConnection {
  transaction<T>(run: (client: SqlConnection) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const schema = new URL('./migrations/001-initial.sql', import.meta.url);

export function connectPostgres(connectionString = process.env.DATABASE_URL): Database {
  if (!connectionString) throw new Error('Set DATABASE_URL to the Sphere PostgreSQL connection URL.');
  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5_000,
    options: '-c search_path=sphere,pg_catalog',
    types: {
      getTypeParser(oid, format) {
        if (oid === 20 && format === 'text') {
          return (value: string) => {
            const number = Number(value);
            if (!Number.isSafeInteger(number)) throw new Error('PostgreSQL returned an integer outside the safe range.');
            return number;
          };
        }
        return types.getTypeParser(oid, format);
      },
    },
  });
  pool.on('error', (error: Error & { code?: string }) => console.error('PostgreSQL connection error:', error.code ?? error.name));
  return {
    query: (text, values) => pool.query(text, values),
    async transaction<T>(run: (connection: SqlConnection) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        try {
          const result = await run({ query: (text, values) => client.query(text, values) });
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function initializeDatabase(database: Pick<Database, 'transaction'>) {
  const sql = await readFile(schema, 'utf8');
  await database.transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(197332584, 1)');
    if (client.exec) await client.exec(sql);
    else await client.query(sql);
  });
}
