import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createAgent } from './agent.ts';
import { createChatTitles, type HistoryEntry, type StoredThread } from './chat-history.ts';
import { storedResultContext } from './chat-follow-up.ts';
import { conversationAccess } from './conversation-memory.ts';
import { createSeed } from './seed.ts';
import { openStore } from './store.ts';
import { currencies, rates, regions } from './sales.ts';
import { RequestError } from './request-error.ts';
import { saleInput, transactionRpc } from './transaction-rpc.ts';
import { noTelemetry, type Telemetry } from './telemetry/index.ts';
import { createSimulator } from './simulator.ts';
import { createSandbox } from './sandbox.ts';
import { createExchangeRates, type ExchangeRates } from './exchange-rates.ts';
import { recordConversion, recordedTransaction } from '../shared/money.ts';
import type { DashboardSnapshot, DashboardUpdate } from '../shared/dashboard-data.ts';
import { countryFor, markets } from '../shared/markets.ts';
import { maxChatMessageLength, validChatFiles } from '../shared/chat-files.ts';
import { validChartNotes, type ChartNoteContext } from '../shared/chart-note-context.ts';
import { isChatDiagram } from '../shared/chat-visual.ts';
import { activeTransactionDraft, validTransactionDraft, type TransactionDraft } from './transaction-draft.ts';
import { approvalDecision, matchesReviewedDraft, parseReviewedDraft } from './transaction-approval.ts';

import { htmlPage, pagePaths, publicAssets, securityHeaders } from './web-files.ts';

import type { Database } from './database.ts';
import type { Model } from './model.ts';
import type { SpendLedger } from './model-spend.ts';
import type { TransactionFilters } from '../shared/filters.ts';

type Sale = ReturnType<typeof saleInput.parse>;
type ApprovalAction = 'approve' | 'cancel' | 'undo';
type PendingApproval = { id: string; sale: Sale; decision?: undefined } | { id: string; decision: 'approve' | 'undo'; sale?: undefined };
type ChatTrace = { route: string; reason: string; durationMs?: number; id?: string; steps?: string[]; approach?: string };
type AgentReply = {
  kind: string; message: string; markdown?: string; confidence?: string; tool?: string; choices?: string[];
  filters?: TransactionFilters; interpretation?: string[]; trace?: ChatTrace; sandboxPlan?: HistoryEntry['sandboxPlan'];
  presentDraft?: boolean; approvalId?: string; reasonCode?: string; topic?: string; learned?: unknown;
  chartNotes?: Pick<ChartNoteContext, 'total' | 'excerpts'>; diagram?: HistoryEntry['diagram'];
};
type StoredHistory = Awaited<ReturnType<ReturnType<typeof openStore>['history']['read']>>;
type UndoStatus = ReturnType<ReturnType<typeof openStore>['transactionUndoStatus']>;
type AppOptions = {
  database: Database;
  model?: Model | null;
  createModel?: (spend: SpendLedger) => Model | null;
  clock?: () => Date;
  onSeed?: () => void;
  telemetry?: Telemetry;
  simulationDelay?: () => number;
  exposeTraceIds?: boolean;
  modelCallsPerMinute?: number;
  exchangeRateMode?: 'demo' | 'reference';
  exchangeRates?: ExchangeRates;
};

const insightThreadId = '00000000-0000-4000-8000-000000000001';
const approvalKey = (scope: string, conversation: string) => `${scope}:${conversation}:write-approval`;
const chatCookie = 'sphere_chat';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function chatCookieName(req: IncomingMessage) {
  const port = req.headers.host?.match(/:(\d+)$/)?.[1];
  return port ? `${chatCookie}_${port}` : chatCookie;
}

function chatSessionId(req: IncomingMessage) {
  const name = chatCookieName(req);
  const cookie = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(name + '='));
  const id = cookie?.slice(name.length + 1);
  return isUuid(id) ? id : null;
}

function isUuid(id: unknown): id is string {
  return typeof id === 'string' && uuid.test(id);
}

function validThreadId(id: unknown): id is string {
  return typeof id === 'string' && (uuid.test(id) || id === insightThreadId);
}

function validThread(value: unknown): value is StoredThread {
  if (!value || typeof value !== 'object') return false;
  const thread = value as Partial<StoredThread>;
  return validThreadId(thread.id) && typeof thread.greeting === 'string' &&
    Array.isArray(thread.entries) && Array.isArray(thread.draft) && Number.isFinite(thread.updatedAt) &&
    (thread.latestChoice === null || (typeof thread.latestChoice === 'string' && uuid.test(thread.latestChoice)));
}

const reviewStatuses = ['applied', 'review_undo', 'undo_stale', 'undone', 'undo_unavailable'];

function compatibleDiagram(diagram: NonNullable<HistoryEntry['diagram']>) {
  if (!isChatDiagram(diagram) || !('rows' in diagram)) return diagram;
  const steps = diagram.rows.map(row => {
    const [card] = row;
    const step = row.length === 1 ? [card.label, card.detail].filter(Boolean).join(' — ')
      : row.map(card => card.label).join(' / ');
    return step.length <= 160 ? step : step.slice(0, 159).trimEnd() + '…';
  });
  return { ...diagram, steps };
}

async function publicHistory(history: StoredHistory, showTraceIds: boolean, undoStatus: (id: string) => UndoStatus) {
  const statuses = new Map<string, UndoStatus>();
  function statusFor(id: unknown) {
    if (!isUuid(id)) return 'undo_unavailable';
    const existing = statuses.get(id);
    if (existing) return existing;
    const pending = undoStatus(id);
    statuses.set(id, pending);
    return pending;
  }
  async function publicEntry(entry: HistoryEntry | null) {
    if (!entry) return entry;
    const reply = { ...entry };
    if (reply.diagram) reply.diagram = compatibleDiagram(reply.diagram);
    if (!showTraceIds && reply.trace?.id !== undefined) {
      const { id, ...trace } = reply.trace;
      reply.trace = trace;
    }
    const plan = reply.sandboxPlan;
    if (plan?.workspace && reviewStatuses.includes(plan.status)) {
      const status = await statusFor(plan.id);
      reply.sandboxPlan = { ...plan, status: status === 'applied' && plan.status === 'review_undo' ? plan.status : status };
      if (status !== 'applied') delete reply.approvalId;
    }
    if (Array.isArray(reply.transactionChanges)) {
      reply.transactionChanges = (await Promise.all(reply.transactionChanges.map(async change => change ? {
        ...change, canUndo: !change.undoOf && await statusFor(change.id) === 'applied',
      } : change))).filter(Boolean);
    }
    const receipt = reply.status === 'saved' && reply.transaction?.id;
    // Only mark an audited creation as undone. Older receipts may predate the journal.
    if (receipt && await statusFor(receipt) === 'undone') reply.status = 'undone';
    return reply;
  }
  const threads = await Promise.all(history.threads.map(async thread => ({
    ...thread,
    entries: await Promise.all(thread.entries.map(publicEntry)),
  })));
  return { ...history, threads };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { ...securityHeaders, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, limit = 8192): Promise<Record<string, unknown>> {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new RequestError(415, 'Send an application/json request.');
  }
  if (Number(req.headers['content-length']) > limit) throw new RequestError(413, 'Request is too large.');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) {
      req.resume();
      throw new RequestError(413, 'Request is too large.');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError(400, 'Send a valid JSON object.');
  }
}

const eventHeaders = {
  ...securityHeaders, 'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no',
};

function eventFrame(name: string, value: unknown) {
  return `event: ${name}\ndata: ${JSON.stringify(value)}\n\n`;
}

function streamEvent(response: ServerResponse, name: string, value: unknown) {
  if (!response.destroyed) response.write(eventFrame(name, value));
}

async function streamChat(response: ServerResponse, handle: () => Promise<AgentReply> | AgentReply) {
  response.writeHead(200, eventHeaders);
  streamEvent(response, 'status', { message: 'Interpreting…' });
  try {
    const reply = await handle();
    streamEvent(response, 'interpretation', {
      confidence: reply.confidence, filters: reply.filters, interpretation: reply.interpretation, trace: reply.trace,
      markdown: Boolean(reply.markdown), tool: reply.tool, sandboxPlan: Boolean(reply.sandboxPlan),
    });
    const characters = Array.from(reply.markdown ?? reply.message);
    for (let index = 0; index < characters.length; index += 22) {
      streamEvent(response, 'delta', { text: characters.slice(index, index + 22).join('') });
    }
    streamEvent(response, 'done', reply);
  } catch (error) {
    console.error(error);
    streamEvent(response, 'failed', { error: 'The assistant could not complete that request.' });
  } finally {
    response.end();
  }
}

export async function createApp({
  database, model = null, createModel, clock = () => new Date(), onSeed = () => {}, telemetry = noTelemetry,
  simulationDelay, exposeTraceIds = false, modelCallsPerMinute, exchangeRateMode, exchangeRates: suppliedExchangeRates,
}: AppOptions) {
  const store = openStore(database);
  try {
    if (createModel) model = createModel(store.modelSpend);
    if (!await store.seedSource()) {
      onSeed();
      await telemetry.run('seed', async record => {
        const seed = await createSeed(model, clock());
        await store.seed(seed);
        record({ count: seed.rows.length });
      });
    }
  } catch (error) {
    await store.close();
    throw error;
  }

  const exchangeRates = suppliedExchangeRates ?? createExchangeRates(store, { mode: exchangeRateMode, clock: () => clock().getTime() });
  const clients = new Set<ServerResponse>();
  const agent = createAgent({ store, model, clock, telemetry, modelCallsPerMinute });
  const titleChat = createChatTitles(store.history, model);
  const sandbox = createSandbox(store, clock, exchangeRates);
  const simulator = createSimulator({
    sample: async () => (await store.snapshot(clock())).transactions,
    submit: body => recordSale(body, 'simulator'),
    delay: simulationDelay,
  });
  let revision = 0;
  const snapshot = async (): Promise<DashboardSnapshot> => ({
    ...await store.snapshot(clock()), simulationRunning: simulator.running, revision,
  });

  // Commit, publication and initial subscription share one queue, so a new
  // subscriber cannot observe a snapshot between a commit and its update.
  let salesOperations = Promise.resolve();
  function serializeSales<T>(work: () => Promise<T>): Promise<T> {
    const next = salesOperations.then(work);
    salesOperations = next.then(() => {}, () => {});
    return next;
  }

  async function publish(update: Omit<DashboardUpdate, 'revision' | 'asOf' | 'insights'>, refreshInsights = false) {
    revision++;
    if (!clients.size) return;
    try {
      const frame = eventFrame('update', {
        ...update, revision, asOf: clock().toISOString(),
        ...(refreshInsights && { insights: (await store.recentInsights()).reverse() }),
      } satisfies DashboardUpdate);
      for (const client of clients) {
        if (client.writableLength > 256_000) client.destroy();
        else client.write(frame);
      }
    } catch (error) {
      // The mutation already committed. Force subscribers to recover from
      // the authoritative snapshot instead of silently missing the update.
      console.error('Sales update failed:', error instanceof Error ? error.name : 'Error');
      for (const client of clients) client.destroy();
    }
  }

  function recordSale(body: unknown, source: string, auditScope?: string) {
    const parsed = saleInput.safeParse(body);
    if (!parsed.success) throw new RequestError(400, parsed.error.issues[0].message);
    return saveSale(parsed.data, source, auditScope);
  }

  function saveSale(sale: Sale, source: string, auditScope?: string) {
    return telemetry.run('transaction', async record => {
      if (!await store.hasRep(sale.rep)) throw new RequestError(400, 'Choose a sales representative.');
      const date = clock().toISOString();
      const existing = await store.transaction(sale.id);
      const transaction = existing ? { ...sale, date } : recordConversion({ ...sale, date }, await exchangeRates(sale.currency, date));
      return serializeSales(async () => {
        const result = await store.add(transaction, auditScope, Boolean(existing));
        if (result.conflict || !result.transaction) throw new RequestError(409, 'That transaction ID was used for a different sale.');
        if (!result.duplicate) await publish({ transaction: { kind: 'upsert', transaction: result.transaction } }, Boolean(result.insight));
        record({ source, duplicate: result.duplicate, drift: Boolean(result.insight) });
        return { ...result, transaction: result.transaction, duplicate: result.duplicate };
      });
    });
  }

  async function settleChange(scope: string, conversation: string, id: string, decision: ApprovalAction) {
    return serializeSales(async () => {
      const plan = await telemetry.run('transaction.approval', async record => {
        const result = await sandbox.settle(scope, conversation, id, decision);
        record({ decision, outcome: result?.status ?? 'missing' });
        return result;
      });
      if (!plan) throw new RequestError(404, 'That transaction change is unavailable.');
      const { changed, ...publicPlan } = plan;
      if (changed) {
        const after = decision === 'undo' ? plan.before : plan.after;
        const before = decision === 'undo' ? plan.after : plan.before;
        const transaction = after ? { kind: 'upsert' as const, transaction: { ...recordedTransaction(after), country: countryFor(after) } }
          : { kind: 'delete' as const, id: before!.id };
        await publish({ transaction }, !before || !after);
      }
      return publicPlan;
    });
  }

  async function offerApproval(reply: AgentReply, draft: TransactionDraft | null | undefined, key: string, attemptId?: string) {
    const plan = reply.sandboxPlan;
    if (plan?.status === 'pending' || plan?.status === 'review_undo') {
      await store.rememberReply(key, { id: plan.id, decision: plan.status === 'pending' ? 'approve' : 'undo' });
      reply.approvalId = plan.id;
    } else if (reply.presentDraft) {
      const id = attemptId ?? randomUUID();
      const sale = parseReviewedDraft(draft, id);
      if (!sale || !await store.hasRep(sale.rep)) return;
      await store.rememberReply(key, { id, sale });
      reply.approvalId = id;
      reply.message += ' Reply Yes to save it as shown.';
    }
  }

  async function settleApproval(scope: string, conversation: string, pending: PendingApproval, draft: TransactionDraft | null | undefined, approved: boolean) {
    const note = (message: string) => ({ kind: 'note', message,
      trace: { route: 'Transaction approval', reason: 'Handled the reply to the reviewed transaction action.' } });
    if (pending.sale) {
      if (!approved) return note('I kept the draft open.');
      if (!matchesReviewedDraft(parseReviewedDraft(draft, pending.id), pending.sale)) {
        return note('The draft changed. Ask me to review it again before saving.');
      }
      const { transaction, observation, change } = await saveSale(pending.sale, 'chat', scope);
      return { ...note('I saved the transaction.'), savedDraft: { transaction, observation },
        ...(change && { sandboxPlan: { ...change, status: 'applied' } }) };
    }
    if (!approved && pending.decision === 'undo') {
      return { ...note('I cancelled the undo.'), settledApprovalId: pending.id };
    }
    const plan = await settleChange(scope, conversation, pending.id, approved ? pending.decision : 'cancel');
    const messages: Record<string, string> = {
      applied: plan.after ? 'I applied the transaction edit.' : 'I deleted the transaction.',
      cancelled: 'I cancelled the transaction change.',
      stale: 'The transaction changed. Ask me to review it again.',
      undone: plan.alreadyUndone ? 'This change was already undone.' : 'I undid the transaction change.',
      undo_stale: 'A later change prevents this undo.',
    };
    return { ...note(messages[plan.status] ?? 'That transaction change is unavailable.'), sandboxPlan: plan, settledApprovalId: pending.id };
  }

  const catalog = async () => ({ ...await store.catalog(), currencies, regions, rates, countries: markets.map(market => market.name) });
  const rpc = transactionRpc({ catalog, save: sale => saveSale(sale, 'form') });
  const showTraceIds = exposeTraceIds && process.env.NODE_ENV !== 'production';
  const sendHistory = async (res: ServerResponse, history: StoredHistory, scope: string) => json(res, 200,
    await publicHistory(history, showTraceIds, id => store.transactionUndoStatus(scope, id)));

  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (path.startsWith('/api/trpc/')) {
        for (const [key, value] of Object.entries(securityHeaders)) res.setHeader(key, value);
        res.setHeader('cache-control', 'no-store');
        return rpc(req, res);
      }
      if (req.method === 'GET' && path === '/api/catalog') return json(res, 200, await catalog());
      if (req.method === 'GET' && path === '/api/snapshot') return json(res, 200, await serializeSales(snapshot));
      if (req.method === 'GET' && path === '/api/events') {
        await serializeSales(async () => {
          const frame = eventFrame('snapshot', await snapshot());
          if (res.destroyed) return;
          res.writeHead(200, { ...eventHeaders, connection: 'keep-alive' });
          res.on('close', () => clients.delete(res));
          clients.add(res);
          res.write('retry: 1000\n' + frame);
        });
        return;
      }
      if (req.method === 'POST' && path === '/api/transactions') {
        const result = await recordSale(await readJson(req), 'form');
        return json(res, result.duplicate ? 200 : 201, result);
      }
      if (req.method === 'POST' && path === '/api/chat/transactions') {
        const body = await readJson(req);
        const scope = (await store.history.session(chatSessionId(req)))?.scope ?? body.scope;
        if (typeof scope !== 'string' || !uuid.test(scope)) throw new RequestError(400, 'Open Julie before saving a transaction.');
        const result = await recordSale(body, 'chat', scope);
        if (body.conversationId === undefined || isUuid(body.conversationId)) {
          await store.rememberReply(approvalKey(scope, body.conversationId ?? ''), null);
        }
        return json(res, result.duplicate ? 200 : 201, result);
      }
      if (req.method === 'POST' && path === '/api/simulation') {
        const { running } = await readJson(req);
        if (typeof running !== 'boolean') throw new RequestError(400, 'Set running to true or false.');
        const state = await serializeSales(async () => {
          if (await simulator.setRunning(running)) await publish({ simulationRunning: simulator.running });
          return { running: simulator.running };
        });
        return json(res, 200, state);
      }
      if (path === '/api/chat/history' && req.method === 'POST') {
        const { threads = [], active = null, legacyScope } = await readJson(req, 8 * 1024 * 1024);
        if (!Array.isArray(threads) || !threads.every(validThread) || (active !== null && !validThreadId(active))) {
          throw new RequestError(400, 'Send valid saved conversations.');
        }
        const existing = await store.history.session(chatSessionId(req));
        const id = existing?.id ?? randomUUID();
        const scope = existing?.scope ?? (typeof legacyScope === 'string' && uuid.test(legacyScope) ? legacyScope : randomUUID());
        const history = await store.history.open(id, scope, active, threads);
        if (!existing) {
          const secure = ('encrypted' in req.socket && req.socket.encrypted) || process.env.NODE_ENV === 'production' ? '; Secure' : '';
          res.setHeader('Set-Cookie', `${chatCookieName(req)}=${id}; Path=/api/chat; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}`);
        }
        return await sendHistory(res, history, scope);
      }
      if (path === '/api/chat/history' && ['GET', 'PUT', 'PATCH'].includes(req.method ?? '')) {
        const session = await store.history.session(chatSessionId(req));
        if (!session) throw new RequestError(401, 'Open Julie before saving a conversation.');
        if (req.method === 'GET') return await sendHistory(res, await store.history.read(session.id), session.scope);
        if (req.method === 'PATCH') {
          const { active, chatReturnUsed } = await readJson(req);
          if (chatReturnUsed === true && active === undefined) {
            await store.history.markChatReturn(session.id);
            return json(res, 200, { chatReturnUsed: true });
          }
          if (!validThreadId(active)) throw new RequestError(400, 'Choose a valid conversation.');
          await store.history.activate(session.id, active);
          return json(res, 200, { active });
        }
        const { thread, revision } = await readJson(req, 8 * 1024 * 1024);
        if (!validThread(thread) || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
          throw new RequestError(400, 'Send a valid conversation to save.');
        }
        const saved = await store.history.save(session.id, thread, revision);
        if (saved === null) throw new RequestError(409, 'This chat changed in another tab. Your latest edits are only in this tab.');
        return json(res, 200, { revision: saved });
      }
      if (path === '/api/chat/history/title' && req.method === 'POST') {
        const session = await store.history.session(chatSessionId(req));
        if (!session) throw new RequestError(401, 'Open Julie before titling a conversation.');
        const { id } = await readJson(req);
        if (!validThreadId(id) || id === insightThreadId) throw new RequestError(400, 'Choose a valid conversation.');
        return json(res, 200, { title: await titleChat(session.id, id) });
      }
      if (req.method === 'POST' && ['/api/chat/sandbox', '/api/chat/transaction-change'].includes(path)) {
        const { scope: suppliedScope, conversationId, planId, decision } = await readJson(req);
        const scope = (await store.history.session(chatSessionId(req)))?.scope ?? suppliedScope;
        if (!isUuid(scope) || !isUuid(planId) ||
            (conversationId !== undefined && (typeof conversationId !== 'string' || !uuid.test(conversationId))) ||
            (decision !== 'approve' && decision !== 'cancel' && decision !== 'undo' && decision !== 'check')) throw new RequestError(400, 'Choose an action for the transaction change.');
        if (decision === 'check') return json(res, 200, { status: await store.transactionUndoStatus(scope, planId) });
        const plan = await settleChange(scope, conversationId ?? '', planId, decision);
        await store.rememberReply(approvalKey(scope, conversationId ?? ''), null);
        return json(res, 200, { plan, ...(decision === 'undo' && { transactionChanges: await store.transactionChanges(scope) }) });
      }
      if (req.method === 'POST' && path === '/api/chat') {
        const { scope: suppliedScope, message, replyTo, conversationId, previousTopic, approvalId, draftAttemptId,
          files = [], transactionIds = [], chartNotes, transactionDraft } = await readJson(req, 768 * 1024);
        const session = await store.history.session(chatSessionId(req));
        const scope = session?.scope ?? suppliedScope;
        if (typeof scope !== 'string' || !uuid.test(scope) || typeof message !== 'string' ||
            !message.trim() || message.length > maxChatMessageLength ||
            (replyTo !== undefined && (typeof replyTo !== 'string' || !uuid.test(replyTo))) ||
            (approvalId !== undefined && (typeof approvalId !== 'string' || !uuid.test(approvalId))) ||
            (draftAttemptId !== undefined && (typeof draftAttemptId !== 'string' || !uuid.test(draftAttemptId))) ||
            (conversationId !== undefined && (typeof conversationId !== 'string' || !uuid.test(conversationId))) ||
            (previousTopic !== undefined && previousTopic !== 'identity')) {
          throw new RequestError(400, `Send a browser ID and a message of 1–${maxChatMessageLength.toLocaleString('en-US')} characters.`);
        }
        if (!validChatFiles(files)) throw new RequestError(400, 'Check the text attachments and send up to three files.');
        if (transactionDraft != null && !validTransactionDraft(transactionDraft)) {
          throw new RequestError(400, 'Send valid transaction draft fields.');
        }
        if (chartNotes !== undefined && !validChartNotes(chartNotes)) throw new RequestError(400, 'Send valid chart notes.');
        if (!Array.isArray(transactionIds) || transactionIds.length > 4 ||
            transactionIds.some(id => typeof id !== 'string' || (!uuid.test(id) && !/^[a-f0-9]{32}$/i.test(id)))) {
          throw new RequestError(400, 'Attach a valid transaction.');
        }
        const suppliedDraft = transactionDraft;
        const traceSession = createHash('sha256').update(`${scope}:${conversationId ?? ''}`).digest('hex');
        const answer = () => telemetry.run('chat', async (record, traceId) => {
          const startedAt = performance.now();
          const text = message.trim();
          const conversation = conversationId ?? '';
          const key = approvalKey(scope, conversation);
          let restoredDraft: TransactionDraft | undefined;
          let sandboxReply;
          let reply: AgentReply | undefined;
          let thread: Promise<StoredThread | { entries: [] }> | undefined;
          const loadThread = session && conversationId ? () => {
            thread ??= store.history.thread(session.id, conversationId).then(value => value ?? { entries: [] });
            return thread;
          } : null;
          let draft = suppliedDraft;
          try {
            restoredDraft = draft === undefined && loadThread && !replyTo && !files.length
              ? activeTransactionDraft(await loadThread()) : undefined;
            draft ??= restoredDraft;
            const pending = await store.replyContext<PendingApproval>(key);
            const eligible = !replyTo && !files.length && !transactionIds.length && !chartNotes;
            const decision = eligible ? approvalDecision(text) : null;
            const matchesPending = pending && (approvalId === pending.id || (!session && !approvalId));
            if (pending && (!decision || matchesPending)) await store.rememberReply(key, null);
            if (decision && matchesPending) {
              reply = await settleApproval(scope, conversation, pending, draft, decision === 'approve');
            } else if (decision && approvalId) {
              reply = { kind: 'note', message: 'That review is no longer active. Ask me to show the action again.' };
            }
            sandboxReply = !reply && !replyTo && !files.length &&
              await sandbox.propose(scope, conversation, text, transactionIds, Boolean(draft));
            const notes = !replyTo && !files.length && !sandboxReply ? chartNotes : undefined;
            reply ??= sandboxReply || (notes?.notesOnly ? {
              kind: 'note', message: notes.excerpts.length ? 'Here are the saved chart notes.' : 'There are no saved chart notes for that scope.',
              trace: { route: 'Chart notes', reason: 'Looked up saved notes for the requested chart scope.' },
            } : await agent.ask(scope, text, replyTo, conversationId, files, previousTopic, draft,
              loadThread && (async (turnId?: string) => storedResultContext((await loadThread()).entries, turnId)),
              session && conversationAccess(store.history, session.id, conversationId, loadThread, text)));
            if (!reply) throw new Error('The agent did not return a reply.');
            await offerApproval(reply, draft, key, draftAttemptId);
            if (notes?.excerpts.length && !reply.tool && reply.kind !== 'confirm' && !reply.choices?.length) {
              reply.chartNotes = { excerpts: notes.excerpts, total: notes.total };
              if (reply.kind === 'clarify') {
                reply.kind = 'note';
                reply.message = 'I found these saved chart notes.';
                delete reply.confidence;
                reply.trace = { route: 'Chart notes', reason: 'Found saved notes for the requested chart scope.' };
              }
            }
          } catch (error) {
            console.error('Chat execution failed:', error instanceof Error ? error.name : 'Error');
            reply = {
              kind: 'note', reasonCode: 'chat_execution_failed',
              message: draft
                ? 'I couldn’t complete that request. Your draft is still open. You can retry or continue in the form.'
                : 'I couldn’t complete that request. Try sending it again.',
              trace: { route: 'Chat recovery', reason: 'A chat operation failed before a response was ready.' },
            };
          }
          const durationMs = Math.round(performance.now() - startedAt);
          record({
            outcome: reply.kind, confidence: reply.confidence, tool: reply.tool,
            attachmentCount: files.length, chartNoteCount: reply.chartNotes?.excerpts.length,
            followUp: Boolean(replyTo), learned: Boolean(reply.learned),
            route: reply.trace?.route ?? (sandboxReply ? 'Transaction changes' : 'Conversation'), reasonCode: reply.reasonCode, topic: reply.topic,
            draftSource: draft && (restoredDraft ? 'chat_history' : 'request'),
          });
          const publicTraceId = showTraceIds ? traceId : undefined;
          if (reply.diagram) reply.diagram = compatibleDiagram(reply.diagram);
          if (!reply.trace && !publicTraceId) return reply;
          const trace = reply.trace ?? { route: 'Conversation', reason: 'Answered directly in chat.' };
          return { ...reply, trace: { ...trace, durationMs, ...(publicTraceId && { id: publicTraceId }) } };
        }, traceSession);
        if (req.headers.accept?.includes('text/event-stream')) return await streamChat(res, answer);
        return json(res, 200, await answer());
      }
      const asset = pagePaths.has(path) ? htmlPage : publicAssets.get(path);
      if (asset && (req.method === 'GET' || req.method === 'HEAD')) {
        const [file, contentType] = asset;
        const content = await readFile(new URL(file, import.meta.url));
        res.writeHead(200, { ...securityHeaders, 'content-type': contentType, 'cache-control': 'no-cache' });
        return res.end(req.method === 'HEAD' ? undefined : content);
      }
      return json(res, 404, { error: 'Page not found.' });
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof RequestError) return json(res, error.status, { error: error.message });
      console.error(error);
      if (res.headersSent) return res.destroy();
      return json(res, 500, { error: 'Something went wrong. Please try again.' });
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (client.writableLength > 256_000) client.destroy();
      else if (!client.writableNeedDrain) client.write(': heartbeat\n\n');
    }
  }, 15000).unref();

  return {
    server,
    async close() {
      clearInterval(heartbeat);
      await serializeSales(async () => { await simulator.setRunning(false); });
      await salesOperations;
      for (const client of clients) client.end();
      if (server.listening) {
        await new Promise<void>((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
          server.closeAllConnections();
        });
      }
      await store.close();
    },
  };
}
