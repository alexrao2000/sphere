import { getStored } from './ui.ts';

type ChatThread = {
  id: string;
  revision?: number;
  title?: string;
  updatedAt: number;
  entries: unknown[];
  draft?: unknown;
};

type HistoryState<T extends ChatThread> = { threads: T[]; scope: string; active: string | null; chatReturnUsed?: boolean };

const endpoint = '/api/chat/history';
const historyKey = 'salesroom.conversations';
const activeKey = 'salesroom.activeChat';
const scopeKey = 'salesroom.scope';
const migratedKey = 'salesroom.chatMigrated';
const legacyDraftKeys = ['salesroom.entries', 'salesroom.choice', 'salesroom.draft', 'salesroom.draftComponents'];

async function request<R = unknown>(method: string, value: object, url = endpoint): Promise<R> {
  const body = JSON.stringify(value);
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: method !== 'POST' && new TextEncoder().encode(body).length <= 48_000,
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

export async function openChatHistory<T extends ChatThread>({ createThread, upgradeDraft, reportError, onSaved }: {
  createThread: (scope?: string) => T;
  upgradeDraft: (thread: T) => void;
  reportError: (message: string) => void;
  onSaved: (thread: T) => void;
}) {
  async function load(): Promise<HistoryState<T> & { available: boolean }> {
    let active = getStored<string | null>(sessionStorage, activeKey, null);
    const legacyScope = getStored<string | null>(localStorage, scopeKey, null);
    const threads = Object.values(getStored<Record<string, T>>(localStorage, historyKey, {}));
    if (!getStored(sessionStorage, migratedKey, false)) {
      const entries = getStored<T['entries'] | null>(sessionStorage, legacyDraftKeys[0], null);
      const latestChoice = getStored<unknown>(sessionStorage, legacyDraftKeys[1], null);
      const draft = getStored<string | unknown[] | null>(sessionStorage, legacyDraftKeys[2], null);
      const contexts = getStored<unknown[]>(sessionStorage, legacyDraftKeys[3], []);
      const legacy = {
        ...createThread(legacyScope ?? undefined), legacy: true, entries: entries ?? [], latestChoice, draft: draft ?? '',
        contexts: contexts ?? [], updatedAt: Date.now(),
      } as T;
      upgradeDraft(legacy);
      if (legacy.entries.length || (Array.isArray(legacy.draft) || typeof legacy.draft === "string") && legacy.draft.length) {
        threads.push(legacy);
        active ??= legacy.id;
      }
    }
    for (const thread of threads) upgradeDraft(thread);

    try {
      const saved = await request<HistoryState<T>>('POST', { threads, active, legacyScope });
      try {
        localStorage.removeItem(historyKey);
        localStorage.removeItem(scopeKey);
        for (const key of [activeKey, migratedKey, ...legacyDraftKeys]) sessionStorage.removeItem(key);
      } catch { /* A browser may deny storage access. */ }
      return { ...saved, available: true };
    } catch {
      reportError('Julie couldn’t load saved chats. Messages in this tab may be lost on reload.');
      return { threads, active, scope: legacyScope ?? crypto.randomUUID(), available: false };
    }
  }

  const initial = await (navigator.locks ? navigator.locks.request('sphere-chat-history', load) : load());
  const writes = new WeakMap<T, { dirty: boolean }>();
  const failures = new Set<string>();
  let activation = Promise.resolve();
  let chatReturnUsed = initial.chatReturnUsed === true;

  return {
    ...initial,
    get chatReturnUsed() { return chatReturnUsed; },
    markChatReturnUsed() {
      if (chatReturnUsed) return;
      chatReturnUsed = true;
      if (initial.available) void request('PATCH', { chatReturnUsed: true }).catch(() => {});
    },
    async title(id: string) {
      if (!initial.available) return null;
      return request<{ title: string | null }>('POST', { id }, `${endpoint}/title`).then(result => result.title).catch(() => null);
    },
    select(active: string | null) {
      if (!initial.available) return;
      activation = activation.then(async () => {
        await request('PATCH', { active });
      }).catch((error: unknown) => reportError(error instanceof Error ? error.message : 'Julie couldn’t select the chat.'));
    },
    async save(thread: T) {
      if (!initial.available) return;
      const pending = writes.get(thread);
      if (pending) {
        pending.dirty = true;
        return;
      }

      const state = { dirty: true };
      writes.set(thread, state);
      try {
        while (state.dirty) {
          state.dirty = false;
          const { revision = 0, title, ...snapshot } = thread;
          const saved = await request<{ revision: number }>('PUT', { thread: snapshot, revision });
          thread.revision = saved.revision;
          failures.delete(thread.id);
          if (!failures.size) reportError('');
        }
      } catch (error) {
        failures.add(thread.id);
        const message = error instanceof Error && error.message !== 'Failed to fetch' && error.name !== 'TimeoutError'
          ? error.message : 'Julie couldn’t save this chat. Your latest edits are only in this tab.';
        reportError(message);
      } finally {
        writes.delete(thread);
      }
      if (!failures.has(thread.id)) onSaved(thread);
    },
  };
}
