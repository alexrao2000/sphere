import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { detectDrift, driftWindow, summarize, usdCents } from './sales.js';
import { matchesTransaction } from '../shared/filters.js';
import { countryFor } from '../shared/markets.js';

const columns = 'id, customer, amount_cents AS amountCents, currency, region, rep, date, country';

function dealSummary({ customer, amountCents, currency, rep, date }) {
  return { customer, amountCents, currency, rep, date };
}

function summarizeReport(metric, rows, filters) {
  const currency = filters.currency || 'USD';
  const useNative = Boolean(filters.currency);
  if (metric === 'count') return { metric, count: rows.length };
  if (metric === 'reps') return { metric, count: new Set(rows.map(row => row.rep)).size };
  if (metric === 'repNames') {
    const names = [...new Set(rows.map(row => row.rep))].sort((left, right) => left.localeCompare(right, 'en'));
    return { metric, count: names.length, names };
  }
  if (metric === 'repeat') {
    const customers = new Set(), repeat = new Set();
    for (const row of rows) {
      const customer = row.customer.toLowerCase();
      if (customers.has(customer)) repeat.add(customer);
      customers.add(customer);
    }
    return { metric, count: repeat.size };
  }
  const amounts = rows.map(row => useNative ? row.amountCents : usdCents(row));
  if (metric === 'largest') {
    const cents = amounts.reduce((largest, amount) => Math.max(largest, amount), 0);
    const deal = rows[amounts.indexOf(cents)];
    return { metric, cents, count: rows.length, currency, usdEquivalent: !useNative, deal: deal && dealSummary(deal) };
  }
  const revenue = amounts.reduce((total, amount) => total + amount, 0);
  const cents = metric === 'average' && rows.length ? Math.round(revenue / rows.length) : revenue;
  return { metric, cents, count: rows.length, currency, usdEquivalent: !useNative };
}

export function openStore(filename) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS reps (name TEXT PRIMARY KEY, home_region TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY, customer TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      currency TEXT NOT NULL, region TEXT NOT NULL, rep TEXT NOT NULL REFERENCES reps(name), date TEXT NOT NULL, country TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS transactions_region_currency_date ON transactions(region, currency, date DESC);
    CREATE TABLE IF NOT EXISTS insights (
      id TEXT PRIMARY KEY REFERENCES transactions(id), date TEXT NOT NULL, payload TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS aliases (
      scope TEXT NOT NULL, field TEXT NOT NULL, alias TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (scope, field, alias)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agent_turns (scope TEXT PRIMARY KEY, payload TEXT NOT NULL) STRICT;
  `);
  atomic(() => {
    if (!db.prepare('PRAGMA table_info(transactions)').all().some(column => column.name === 'country')) {
      db.exec('ALTER TABLE transactions ADD COLUMN country TEXT');
    }
  });

  const seedSource = db.prepare("SELECT value FROM metadata WHERE key = 'seed_source'");
  const insertRep = db.prepare('INSERT INTO reps (name, home_region) VALUES (?, ?)');
  const listReps = db.prepare('SELECT name, home_region AS homeRegion FROM reps ORDER BY name');
  const insertRow = db.prepare('INSERT INTO transactions (id, customer, amount_cents, currency, region, rep, date, country) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const getRow = db.prepare(`SELECT ${columns} FROM transactions WHERE id = ?`);
  const listRows = db.prepare(`SELECT ${columns} FROM transactions ORDER BY date DESC, rowid DESC`);
  const sampleRows = db.prepare('SELECT amount_cents AS amountCents FROM transactions WHERE region = ? AND currency = ? ORDER BY date DESC, rowid DESC LIMIT ?');
  const insertInsight = db.prepare('INSERT INTO insights (id, date, payload) VALUES (?, ?, ?)');
  const listInsights = db.prepare('SELECT payload FROM insights ORDER BY date DESC, rowid DESC LIMIT 30');
  const listAliases = db.prepare('SELECT field, alias, value FROM aliases WHERE scope = ?');
  const upsertAlias = db.prepare(`
    INSERT INTO aliases (scope, field, alias, value) VALUES (?, ?, ?, ?)
    ON CONFLICT (scope, field, alias) DO UPDATE SET value = excluded.value
  `);
  const loadTurn = db.prepare('SELECT payload FROM agent_turns WHERE scope = ?');
  const saveTurn = db.prepare(`
    INSERT INTO agent_turns (scope, payload) VALUES (?, ?)
    ON CONFLICT (scope) DO UPDATE SET payload = excluded.payload
  `);

  function atomic(write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function insert(transaction) {
    insertRow.run(transaction.id, transaction.customer, transaction.amountCents, transaction.currency,
      transaction.region, transaction.rep, transaction.date, transaction.country ?? null);
  }

  return {
    seedSource: () => seedSource.get()?.value,
    seed: ({ reps, rows, source }) => atomic(() => {
      if (seedSource.get()) return;
      for (const rep of reps) insertRep.run(rep.name, rep.region);
      for (const row of rows) insert(row);
      db.prepare("INSERT INTO metadata (key, value) VALUES ('seed_source', ?)").run(source);
    }),
    catalog: () => ({
      reps: listReps.all(),
      customers: db.prepare('SELECT DISTINCT customer FROM transactions ORDER BY customer').all().map(row => row.customer),
    }),
    snapshot(now) {
      const transactions = listRows.all().map(row => ({ ...row, country: countryFor(row) }));
      return {
        asOf: now.toISOString(),
        transactions,
        analytics: summarize(transactions, now),
        insights: listInsights.all().reverse().map(row => JSON.parse(row.payload)),
        seedSource: seedSource.get()?.value,
      };
    },
    reports(metrics, filters, preview = false) {
      const rows = listRows.all().filter(row => matchesTransaction(row, filters));
      const reports = metrics.map(metric => summarizeReport(metric, rows, filters));
      if (preview) {
        reports[0].dealCount = rows.length;
        reports[0].deals = rows.slice(0, 5).map(dealSummary);
      }
      return reports;
    },
    add: transaction => atomic(() => {
      const existing = getRow.get(transaction.id);
      if (existing) {
        const fields = ['customer', 'amountCents', 'currency', 'region', 'rep', 'country'];
        const conflict = fields.some(field => existing[field] !== transaction[field]);
        return { transaction: { ...existing, country: countryFor(existing) }, duplicate: true, conflict };
      }
      const insight = detectDrift(transaction, sampleRows.all(transaction.region, transaction.currency, driftWindow));
      insert(transaction);
      if (insight) insertInsight.run(insight.id, insight.date, JSON.stringify(insight));
      return { transaction: { ...transaction, country: countryFor(transaction) }, insight, duplicate: false };
    }),
    aliases: scope => listAliases.all(scope),
    turn: scope => JSON.parse(loadTurn.get(scope)?.payload ?? 'null'),
    saveResolution: (scope, turn, learned, aliasScope = scope) => atomic(() => {
      if (learned) upsertAlias.run(aliasScope, learned.field, learned.alias, learned.value);
      saveTurn.run(scope, JSON.stringify(turn));
    }),
    close: () => db.close(),
  };
}
