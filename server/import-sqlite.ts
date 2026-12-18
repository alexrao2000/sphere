import { DatabaseSync } from 'node:sqlite';
import type { Database } from './database.ts';
import { convertedCents, demoQuote, type Currency } from '../shared/money.ts';

const tables = [
  'metadata', 'reps', 'transactions', 'exchange_rates', 'insights', 'aliases', 'memory_lessons', 'model_spend', 'agent_turns',
  'agent_reply_context', 'sandbox_plans', 'sandbox_rows', 'transaction_change_events',
  'transaction_change_heads', 'chat_sessions', 'chat_threads',
];
const orderedTables = new Set(['transactions', 'insights', 'sandbox_rows', 'transaction_change_events']);
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';

export async function importSqlite(filename: string, database: Database) {
  const source = new DatabaseSync(filename, { readOnly: true });
  try {
    source.exec('BEGIN');
    const legacyTables = new Set(source.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => row.name));
    if (!legacyTables.has('transactions') || !legacyTables.has('metadata')) throw new Error('The file is not a Sphere database.');

    return await database.transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(197332584, 2)');
      await client.query('LOCK TABLE ' + tables.join(', ') + ' IN SHARE ROW EXCLUSIVE MODE');
      for (const table of tables) {
        if ((await client.query('SELECT 1 FROM ' + quote(table) + ' LIMIT 1')).rows.length) {
          throw new Error('The PostgreSQL target already contains Sphere data. Import into an empty review database.');
        }
      }
      const imported: Record<string, number> = {};
      for (const table of tables) {
        if (!legacyTables.has(table)) continue;
        const name = quote(table);
        const { rows: fields } = await client.query<{ column_name: string }>(
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'sphere' AND table_name = $1",
          [table],
        );
        const allowed = new Set(fields.map(row => row.column_name));
        const columns = source.prepare('PRAGMA table_info(' + name + ')').all()
          .map(row => row.name).filter((column): column is string => typeof column === 'string' && allowed.has(column) && column !== 'sequence');
        const select = columns.map(quote).join(', ');
        const ordered = orderedTables.has(table);
        const rows = source.prepare('SELECT ' + select + (ordered ? ', rowid AS sequence' : '') + ' FROM ' + name + ' ORDER BY rowid');
        if (ordered) columns.push('sequence');
        const missingConversion = table === 'transactions' && !columns.includes('usd_amount_cents');
        if (missingConversion) columns.push('usd_amount_cents', 'conversion_rate', 'conversion_timestamp', 'conversion_source');
        const parameters = columns.map((_, index) => '$' + (index + 1)).join(', ');
        const insert = 'INSERT INTO ' + name + ' (' + columns.map(quote).join(', ') + ') VALUES (' + parameters + ')';
        let count = 0;
        for (const row of rows.iterate()) {
          const conversion = missingConversion ? demoQuote(String(row.currency) as Currency, String(row.date)) : undefined;
          const values = conversion ? { ...row, usd_amount_cents: convertedCents(Number(row.amount_cents), conversion.rate), conversion_rate: conversion.rate,
            conversion_timestamp: conversion.timestamp, conversion_source: conversion.source } : row;
          await client.query(insert, columns.map(column => {
            const value = values[column];
            return value instanceof Uint8Array ? Buffer.from(value) : typeof value === 'bigint' ? String(value) : value;
          }));
          count++;
        }
        imported[table] = count;
        if (ordered || table === 'model_spend') {
          const identity = ordered ? 'sequence' : 'id';
          await client.query(
            'SELECT setval(pg_get_serial_sequence($1, $2), COALESCE(MAX(' + quote(identity) + '), 1), COUNT(*) > 0) FROM ' + name,
            ['sphere.' + table, identity],
          );
        }
      }
      await client.query(`INSERT INTO memory_lessons (scope, id, topic, kind, content, evidence, binding_field, binding_alias, binding_value, updated_at)
        SELECT scope, 'binding:' || field || ':' || alias, 'entities/' || field, 'binding', alias || ' means ' || value,
          '', field, alias, value, 0 FROM aliases ON CONFLICT DO NOTHING`);
      return imported;
    });
  } finally {
    source.close();
  }
}
