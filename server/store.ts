import { createChatHistory } from './chat-history.ts';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { dealSizeChange, detectDrift, driftWindow, summarize, usdCents, type TransactionObservation } from './sales.ts';
import { matchesTransaction, type TransactionFilters } from '../shared/filters.ts';
import { countryFor } from '../shared/markets.ts';
import { relatedSalesObservation } from './sales-observation.ts';
import { createLessonStore } from './lesson-store.ts';

import { recordConversion, recordedQuote, recordedTransaction, type Transaction } from '../shared/money.ts';
import type { CachedRate } from './exchange-rates.ts';
import type { Database, SqlConnection, SqlParameter } from './database.ts';
import type { SpendLedger } from './model-spend.ts';

type Insight = NonNullable<ReturnType<typeof detectDrift>>;
type InsightRow = { id: string; date: string; payload: string };
type Alias = { field: string; alias: string; value: string };
type PayloadRow = { payload: string };
type SandboxRow = { id?: string; planId: string; payload: string | null };
type AffectedRows = { before: Transaction; after: Transaction | null } | { before: Transaction | null; after: Transaction };
type StoredChange = AffectedRows & {
  id: string; workspace?: boolean; revision: string | null; removedInsight?: InsightRow;
};
type SettledChange = StoredChange & { status: string; changed?: boolean; alreadyUndone?: boolean };
type SandboxPlan = StoredChange & { before: Transaction };
export type PrepareStatement = <Row extends object = Record<string, unknown>>(text: string) => {
  run(...values: SqlParameter[]): Promise<{ rows: Row[] }>;
  all(...values: SqlParameter[]): Promise<Row[]>;
  get(...values: SqlParameter[]): Promise<Row | undefined>;
};
export type AtomicWrite = <T>(write: () => Promise<T>) => Promise<T>;
type Seed = { reps: Array<{ name: string; region: string }>; rows: Transaction[]; source: string };
type Recording =
  | { conflict: true; transaction?: undefined; duplicate?: undefined; change?: undefined; insight?: undefined; observation?: undefined }
  | { transaction: Transaction; duplicate: boolean; conflict?: boolean; change?: StoredChange; insight?: Insight | null; observation: TransactionObservation };

const columns = 'transactions.id, customer, amount_cents AS "amountCents", currency, region, rep, date, country, usd_amount_cents AS "usdAmountCents", conversion_rate::float8 AS "conversionRate", conversion_timestamp AS "conversionTimestamp", conversion_source AS "conversionSource"';

function dealSummary({ id, customer, amountCents, currency, rep, date }: Transaction) {
  return { id, customer, amountCents, currency, rep, date };
}

function summarizeReport(metric: string, rows: readonly Transaction[], filters: TransactionFilters) {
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

export function openStore(database: Database) {
  const connection = new AsyncLocalStorage<SqlConnection>();
  const prepare: PrepareStatement = <Row extends object>(text: string) => {
    const run = (...values: SqlParameter[]) => (connection.getStore() ?? database).query<Row>(text, values);
    return {
      run,
      all: async (...values: SqlParameter[]) => (await run(...values)).rows,
      get: async (...values: SqlParameter[]) => (await run(...values)).rows[0],
    };
  };

  const seedSource = prepare<{ value: string }>("SELECT value FROM metadata WHERE key = 'seed_source'");
  const insertRep = prepare('INSERT INTO reps (name, home_region) VALUES ($1, $2)');
  const listReps = prepare<{ name: string; homeRegion: string }>('SELECT name, home_region AS "homeRegion" FROM reps ORDER BY name');
  const findRep = prepare('SELECT 1 FROM reps WHERE name = $1');
  const insertRow = prepare('INSERT INTO transactions (id, customer, amount_cents, currency, region, rep, date, country, usd_amount_cents, conversion_rate, conversion_timestamp, conversion_source) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)');
  const getRow = prepare<Transaction>(`SELECT ${columns} FROM transactions WHERE id = $1`);
  const editRow = prepare('UPDATE transactions SET customer = $1, amount_cents = $2, currency = $3, region = $4, rep = $5, country = $6, usd_amount_cents = $7, conversion_rate = $8, conversion_timestamp = $9, conversion_source = $10 WHERE id = $11');
  const deleteRow = prepare('DELETE FROM transactions WHERE id = $1');
  const deleteInsight = prepare('DELETE FROM insights WHERE id = $1');
  const listRows = prepare<Transaction>(`SELECT ${columns} FROM transactions ORDER BY date DESC, sequence DESC`);
  const workspaceRows = prepare<Transaction & { revision: string | null }>(`SELECT ${columns}, change_id AS revision FROM transactions
    LEFT JOIN transaction_change_heads ON transaction_id = transactions.id ORDER BY date DESC, sequence DESC`);
  const explorationRows = prepare<Transaction>(`SELECT ${columns} FROM transactions
    WHERE date >= $1 AND date < $2 ORDER BY date DESC, sequence DESC LIMIT $3`);
  const sampleRows = prepare<Pick<Transaction, 'amountCents'>>('SELECT amount_cents AS "amountCents" FROM transactions WHERE region = $1 AND currency = $2 ORDER BY date DESC, sequence DESC LIMIT $3');
  const priorSampleRows = prepare<Pick<Transaction, 'amountCents'>>(`SELECT amount_cents AS "amountCents" FROM transactions
    WHERE region = $1 AND currency = $2 AND sequence < (SELECT sequence FROM transactions WHERE id = $3)
    ORDER BY date DESC, sequence DESC LIMIT $4`);
  const hasEarlierSale = prepare('SELECT 1 FROM transactions WHERE sequence < (SELECT sequence FROM transactions WHERE id = $1) LIMIT 1');
  const insertInsight = prepare('INSERT INTO insights (id, date, payload) VALUES ($1, $2, $3)');
  const getInsight = prepare<InsightRow>('SELECT id, date, payload FROM insights WHERE id = $1');
  const listInsights = prepare<PayloadRow>('SELECT payload FROM insights ORDER BY date DESC, sequence DESC LIMIT 30');
  const readExchangeRates = prepare<CachedRate>('SELECT currency, rate::float8 AS rate, observed_at AS "observedAt", fetched_at AS "fetchedAt" FROM exchange_rates WHERE quote_date = $1');
  const previousExchangeRate = prepare<CachedRate>(`SELECT currency, rate::float8 AS rate, observed_at AS "observedAt", fetched_at AS "fetchedAt" FROM exchange_rates
    WHERE currency = $1 AND quote_date <= $2 ORDER BY quote_date DESC LIMIT 1`);
  const putExchangeRate = prepare(`INSERT INTO exchange_rates (quote_date, currency, rate, observed_at, fetched_at) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (quote_date, currency) DO UPDATE SET rate = excluded.rate, observed_at = excluded.observed_at, fetched_at = excluded.fetched_at
    WHERE exchange_rates.fetched_at <= excluded.fetched_at`);
  const clearModelSpend = prepare('DELETE FROM model_spend WHERE started_at <= $1');
  const totalModelSpend = prepare<{ total: number }>('SELECT coalesce(sum(micros), 0)::bigint AS total FROM model_spend');
  const addModelSpend = prepare<{ id: number }>('INSERT INTO model_spend (started_at, micros) VALUES ($1, $2) RETURNING id');
  const settleModelSpend = prepare('UPDATE model_spend SET micros = $1 WHERE id = $2');
  const loadTurn = prepare<PayloadRow>('SELECT payload FROM agent_turns WHERE scope = $1');
  const saveTurn = prepare(`
    INSERT INTO agent_turns (scope, payload) VALUES ($1, $2)
    ON CONFLICT (scope) DO UPDATE SET payload = excluded.payload
  `);
  const loadReplyContext = prepare<PayloadRow>('SELECT payload FROM agent_reply_context WHERE scope = $1');
  const saveReplyContext = prepare(`
    INSERT INTO agent_reply_context (scope, payload) VALUES ($1, $2)
    ON CONFLICT (scope) DO UPDATE SET payload = excluded.payload
  `);
  const clearReplyContext = prepare('DELETE FROM agent_reply_context WHERE scope = $1');
  const getSandbox = prepare<SandboxRow>('SELECT plan_id AS "planId", payload FROM sandbox_rows WHERE scope = $1 AND transaction_id = $2');
  const listSandbox = prepare<SandboxRow & { id: string }>('SELECT transaction_id AS id, plan_id AS "planId", payload FROM sandbox_rows WHERE scope = $1 ORDER BY sequence DESC');
  const putSandbox = prepare(`
    INSERT INTO sandbox_rows (scope, transaction_id, plan_id, payload) VALUES ($1, $2, $3, $4)
    ON CONFLICT (scope, transaction_id) DO UPDATE SET plan_id = excluded.plan_id, payload = excluded.payload
  `);
  const insertPlan = prepare("INSERT INTO sandbox_plans (id, scope, conversation, status, payload) VALUES ($1, $2, $3, 'pending', $4)");
  const findPlan = prepare<PayloadRow & { status: string }>('SELECT status, payload FROM sandbox_plans WHERE id = $1 AND scope = $2 AND conversation = $3');
  const settlePlan = prepare('UPDATE sandbox_plans SET status = $1 WHERE id = $2');
  const appendChange = prepare('INSERT INTO transaction_change_events (id, scope, at, undo_of, payload) VALUES ($1, $2, $3, $4, $5)');
  const getChange = prepare<PayloadRow & { undoOf: string | null }>('SELECT payload, at, undo_of AS "undoOf" FROM transaction_change_events WHERE id = $1 AND scope = $2');
  const findReversal = prepare('SELECT 1 FROM transaction_change_events WHERE undo_of = $1');
  const listChanges = prepare<PayloadRow & { id: string; at: string; undoOf: string | null }>('SELECT id, payload, at, undo_of AS "undoOf" FROM transaction_change_events WHERE scope = $1 ORDER BY sequence DESC LIMIT 20');
  const getHead = prepare<{ id: string }>('SELECT change_id AS id FROM transaction_change_heads WHERE transaction_id = $1');
  const setHead = prepare(`INSERT INTO transaction_change_heads (transaction_id, change_id) VALUES ($1, $2)
    ON CONFLICT (transaction_id) DO UPDATE SET change_id = excluded.change_id`);
  const clearHead = prepare('DELETE FROM transaction_change_heads WHERE transaction_id = $1');

  function atomic<T>(write: () => Promise<T>) {
    return database.transaction(client => connection.run(client, async () => {
      // Keep ordered writes, idempotency checks, and the spend cap serialized across connections.
      await client.query('SELECT pg_advisory_xact_lock(197332584, 2)');
      return write();
    }));
  }

  const memory = createLessonStore(prepare, atomic);

  async function observationFor(id: string, comparison: ReturnType<typeof dealSizeChange>): Promise<TransactionObservation> {
    return comparison.sampleSize || await hasEarlierSale.get(id) ? comparison : { ...comparison, firstWorkspaceDeal: true };
  }

  function insert(transaction: Transaction) {
    const row = recordedTransaction(transaction);
    return insertRow.run(row.id, row.customer, row.amountCents, row.currency, row.region, row.rep, row.date, row.country ?? null,
      row.usdAmountCents, row.conversionRate, row.conversionTimestamp, row.conversionSource);
  }

  function sameRow(a: Transaction | null | undefined, b: Transaction | null | undefined) {
    if (!a || !b) return !a && !b;
    const left = recordedTransaction(a);
    const right = recordedTransaction(b);
    return (Object.keys(left) as (keyof Transaction)[]).every(field => left[field] === right[field]);
  }

  async function recordChange(scope: string, plan: StoredChange, at: string) {
    const id = plan.after?.id ?? plan.before!.id;
    await appendChange.run(plan.id, scope, at, null, JSON.stringify(plan));
    await setHead.run(id, plan.id);
  }

  async function writeChange(before: Transaction | null, after: Transaction | null) {
    if (!after) {
      if (!before) return;
      await deleteInsight.run(before.id);
      await deleteRow.run(before.id);
    }
    else if (!before) await insert(after);
    else {
      const row = recordedTransaction(after);
      await editRow.run(row.customer, row.amountCents, row.currency, row.region, row.rep, row.country ?? null,
        row.usdAmountCents, row.conversionRate, row.conversionTimestamp, row.conversionSource, row.id);
    }
  }

  const canUndo = async (plan: StoredChange) => {
    const id = plan.after?.id ?? plan.before!.id;
    return (await getHead.get(id))?.id === plan.id && sameRow(await getRow.get(id), plan.after);
  };
  async function undoState(scope: string, id: string) {
    const change = await getChange.get(id, scope);
    if (!change || change.undoOf) return { status: 'undo_unavailable' as const };
    const { removedInsight, ...plan } = JSON.parse(change.payload) as StoredChange;
    const status = await findReversal.get(id) ? 'undone' : await canUndo(plan) ? 'applied' : 'undo_stale';
    return { plan, removedInsight, status };
  }

  const recentInsights = async () => (await listInsights.all()).map(row => JSON.parse(row.payload) as Insight);

  async function matchingSales(filters: TransactionFilters) {
    return (await listRows.all()).filter(row => matchesTransaction(row, filters));
  }

  const unpackSandbox = (row: SandboxRow) => ({ ...row, transaction: row.payload === null ? null : JSON.parse(row.payload) as Transaction });

  async function sandboxSales(scope: string) {
    const original = await listRows.all();
    const changed = new Map((await listSandbox.all(scope)).map(row => [row.id, unpackSandbox(row)]));
    return original.flatMap<{ row: Transaction; revision: string | null }>(row => {
      const copy = changed.get(row.id);
      if (copy) return copy.transaction ? [{ row: copy.transaction, revision: copy.planId }] : [];
      return [{ row: { ...row, country: countryFor(row) }, revision: null }];
    });
  }

  const modelSpend: SpendLedger = {
    reserve: (time, cutoff, limit, micros) => atomic(async () => {
      await clearModelSpend.run(cutoff);
      const current = await totalModelSpend.get();
      if (!current) throw new Error('Could not read the current model spend.');
      if (current.total + micros > limit) return null;
      const reservation = await addModelSpend.get(time, micros);
      if (!reservation) throw new Error('Could not reserve model spend.');
      return reservation.id;
    }),
    settle: (id, micros) => settleModelSpend.run(micros, id),
  };
  return {
    history: createChatHistory(prepare, atomic),
    modelSpend,
    exchangeRates: (date: string) => readExchangeRates.all(date),
    priorExchangeRate: (currency: string, date: string) => previousExchangeRate.get(currency, date),
    saveExchangeRates: (date: string, quotes: CachedRate[]) => atomic(async () => {
      for (const quote of quotes) await putExchangeRate.run(date, quote.currency, quote.rate, quote.observedAt, quote.fetchedAt);
    }),
    matchingSales,
    explorationRows: (from: string | null, until: string | null, limit: number) => explorationRows.all(from, until, limit),
    recentInsights,
    transaction: (id: string) => getRow.get(id),
    sandboxSales,
    async workspaceSales() {
      return (await workspaceRows.all()).map(({ revision, ...row }) => ({ row, revision }));
    },
    sandboxChanges: async (scope: string) => Promise.all((await listSandbox.all(scope)).map(async row => ({
      before: await getRow.get(row.id), after: unpackSandbox(row).transaction,
    }))),
    async proposeSandboxChange(scope: string, conversation: string, plan: SandboxPlan) {
      const before = recordedTransaction(plan.before);
      const after = plan.after && (plan.after.currency === before.currency
        ? recordConversion(plan.after, recordedQuote(before)) : recordedTransaction(plan.after));
      const normalized = { ...plan, before, after };
      await insertPlan.run(plan.id, scope, conversation, JSON.stringify(normalized));
      return { ...normalized, status: 'pending' };
    },
    settleSandboxChange(scope: string, conversation: string, id: string, approve: boolean, now: Date): Promise<SettledChange | null> {
      return atomic(async () => {
        const entry = await findPlan.get(id, scope, conversation);
        if (!entry) return null;
        const plan = JSON.parse(entry.payload) as SandboxPlan;
        if (entry.status !== 'pending') return { ...plan, status: entry.status };
        if (plan.workspace) {
          const current = await getRow.get(plan.before.id);
          const revision = (await getHead.get(plan.before.id))?.id ?? null;
          const status = !approve ? 'cancelled' : revision !== plan.revision || !sameRow(current, plan.before) ? 'stale' : 'applied';
          if (status === 'applied') {
            const removedInsight = !plan.after && await getInsight.get(plan.before.id);
            await writeChange(plan.before, plan.after);
            await recordChange(scope, { ...plan, ...(removedInsight && { removedInsight }) }, now.toISOString());
          }
          await settlePlan.run(status, id);
          return { ...plan, status, ...(status === 'applied' && { changed: true }) };
        }
        const current = await getSandbox.get(scope, plan.before.id);
        const status = !approve ? 'cancelled' : (current?.planId ?? null) !== plan.revision ? 'stale' : 'applied';
        if (status === 'applied') await putSandbox.run(scope, plan.before.id, id, plan.after && JSON.stringify(plan.after));
        await settlePlan.run(status, id);
        return { ...plan, status };
      });
    },
    transactionChanges: async (scope: string) => Promise.all((await listChanges.all(scope)).map(async ({ payload, at, undoOf }) => {
      const { removedInsight, ...plan } = JSON.parse(payload) as StoredChange;
      return { ...plan, at, undoOf, canUndo: !undoOf && await canUndo(plan) };
    })),
    transactionUndoStatus: async (scope: string, id: string) => (await undoState(scope, id)).status,
    undoTransactionChange(scope: string, id: string, now: Date): Promise<SettledChange | null> {
      return atomic(async () => {
        const { plan, removedInsight, status } = await undoState(scope, id);
        if (!plan) return null;
        if (status !== 'applied') return { ...plan, status, ...(status === 'undone' && { alreadyUndone: true }) };
        const transactionId = plan.before?.id ?? plan.after!.id;
        await writeChange(plan.after, plan.before);
        if (removedInsight) await insertInsight.run(removedInsight.id, removedInsight.date, removedInsight.payload);
        const reversal = { id: randomUUID(), workspace: true, before: plan.after, after: plan.before };
        await appendChange.run(reversal.id, scope, now.toISOString(), id, JSON.stringify(reversal));
        if (plan.revision) await setHead.run(transactionId, plan.revision);
        else await clearHead.run(transactionId);
        await settlePlan.run('undone', id);
        return { ...plan, status: 'undone', changed: true };
      });
    },
    seedSource: async () => (await seedSource.get())?.value,
    seed: ({ reps, rows, source }: Seed) => atomic(async () => {
      if (await seedSource.get()) return;
      for (const rep of reps) await insertRep.run(rep.name, rep.region);
      for (const row of rows) await insert(row);
      await prepare("INSERT INTO metadata (key, value) VALUES ('seed_source', $1)").run(source);
    }),
    hasRep: async (name: unknown) => typeof name === 'string' && Boolean(await findRep.get(name)),
    catalog: async () => ({
      reps: await listReps.all(),
      customers: (await prepare<{ customer: string }>('SELECT DISTINCT customer FROM transactions ORDER BY customer').all()).map(row => row.customer),
    }),
    async snapshot(now: Date) {
      const transactions = (await listRows.all()).map(row => ({ ...row, country: countryFor(row) }));
      return {
        asOf: now.toISOString(),
        transactions,
        analytics: summarize(transactions, now),
        insights: (await recentInsights()).reverse(),
        seedSource: (await seedSource.get())?.value,
      };
    },
    async analyze(metrics: string[], filters: TransactionFilters, previewLimit?: number, order = 'recent') {
      const rows = await matchingSales(filters);
      const reports = metrics.map(metric => summarizeReport(metric, rows, filters));
      if (previewLimit && order !== 'recent') {
        const value = filters.currency ? (row: Transaction) => row.amountCents : usdCents;
        const direction = order === 'smallest' ? 1 : -1;
        rows.sort((a, b) => direction * (value(a) - value(b)));
      }
      const preview = previewLimit ? { total: rows.length, order, deals: rows.slice(0, previewLimit).map(dealSummary) } : undefined;
      return {
        reports, preview,
        relatedObservation: order === 'recent' ? relatedSalesObservation(rows, Boolean(filters.currency), { metrics }) : undefined,
      };
    },
    add: (transaction: Transaction, auditScope?: string, existingOnly = false): Promise<Recording> => atomic(async () => {
      const previousChange = auditScope && await getChange.get(transaction.id, auditScope);
      if (previousChange && !await getRow.get(transaction.id)) return { conflict: true };
      const existing = await getRow.get(transaction.id);
      if (existing) {
        const fields = ['customer', 'amountCents', 'currency', 'region', 'rep', 'country'] as const;
        const conflict = fields.some(field => existing[field] !== transaction[field]);
        const sample = await priorSampleRows.all(existing.region, existing.currency, existing.id, driftWindow);
        const comparison = dealSizeChange(existing, sample);
        return { transaction: { ...existing, country: countryFor(existing) }, duplicate: true, conflict,
          ...(previousChange && { change: JSON.parse(previousChange.payload) as StoredChange }),
          observation: await observationFor(existing.id, comparison) };
      }
      if (existingOnly) return { conflict: true };
      transaction = recordedTransaction(transaction);
      const sample = await sampleRows.all(transaction.region, transaction.currency, driftWindow);
      const comparison = dealSizeChange(transaction, sample);
      const insight = detectDrift(transaction, sample, comparison);
      await insert(transaction);
      const change: StoredChange | undefined = auditScope ? { id: transaction.id, workspace: true, before: null, after: transaction, revision: null } : undefined;
      if (auditScope && change) await recordChange(auditScope, change, transaction.date);
      if (insight) await insertInsight.run(insight.id, insight.date, JSON.stringify(insight));
      return { transaction: { ...transaction, country: countryFor(transaction) }, insight, duplicate: false, ...(change && { change }),
        observation: await observationFor(transaction.id, comparison) };
    }),
    memory,
    aliases: memory.aliases,
    turn: async <Turn = unknown>(scope: string): Promise<Turn | null> => JSON.parse((await loadTurn.get(scope))?.payload ?? 'null'),
    replyContext: async <Context = unknown>(scope: string): Promise<Context | null> => JSON.parse((await loadReplyContext.get(scope))?.payload ?? 'null'),
    rememberReply: (scope: string, context: unknown) => context ? saveReplyContext.run(scope, JSON.stringify(context)) : clearReplyContext.run(scope),
    rememberDraftLocation: (draftScope: string, pending: unknown, aliasScope: string, learned?: Alias, options?: Parameters<typeof memory.writeBinding>[2]) => atomic(async () => {
      if (learned) await memory.writeBinding(aliasScope, learned, options);
      if (pending) await saveReplyContext.run(draftScope, JSON.stringify(pending));
      else await clearReplyContext.run(draftScope);
    }),
    saveResolution: (scope: string, turn: unknown, learned?: Alias, aliasScope = scope, options?: Parameters<typeof memory.writeBinding>[2]) => atomic(async () => {
      if (learned) await memory.writeBinding(aliasScope, learned, options);
      await saveTurn.run(scope, JSON.stringify(turn));
    }),
    close: () => database.close(),
  };
}
