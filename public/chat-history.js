import { getStored } from './ui.js';

const endpoint = '/api/chat/history';
const historyKey = 'salesroom.conversations';
const activeKey = 'salesroom.activeChat';
const scopeKey = 'salesroom.scope';
const migratedKey = 'salesroom.chatMigrated';
const legacyDraftKeys = ['salesroom.entries', 'salesroom.choice', 'salesroom.draft', 'salesroom.draftComponents'];

async function request(method, value, url = endpoint) {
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

export async function openChatHistory({ createThread, upgradeDraft, reportError, onSaved }) {
  async function load() {
    let active = getStored(sessionStorage, activeKey, null);
    const legacyScope = getStored(localStorage, scopeKey, null);
    const threads = Object.values(getStored(localStorage, historyKey, {}));
    if (!getStored(sessionStorage, migratedKey, false)) {
      const [entries, latestChoice, draft, contexts] = legacyDraftKeys.map(key => getStored(sessionStorage, key, null));
      const legacy = {
        ...createThread(legacyScope ?? undefined), legacy: true, entries: entries ?? [], latestChoice, draft: draft ?? '',
        contexts: contexts ?? [], updatedAt: Date.now(),
      };
      upgradeDraft(legacy);
      if (legacy.entries.length || legacy.draft.length) {
        threads.push(legacy);
        active ??= legacy.id;
      }
    }
    for (const thread of threads) upgradeDraft(thread);

    try {
      const saved = await request('POST', { threads, active, legacyScope });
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
  const writes = new WeakMap();
  const failures = new Set();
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
    async title(id) {
      if (!initial.available) return null;
      return request('POST', { id }, `${endpoint}/title`).then(result => result.title).catch(() => null);
    },
    select(active) {
      if (!initial.available) return;
      activation = activation.then(() => request('PATCH', { active })).catch(error => reportError(error.message));
    },
    async save(thread) {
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
          const saved = await request('PUT', { thread: snapshot, revision });
          thread.revision = saved.revision;
          failures.delete(thread.id);
          if (!failures.size) reportError('');
        }
      } catch (error) {
        failures.add(thread.id);
        reportError(error.message === 'Failed to fetch' || error.name === 'TimeoutError'
          ? 'Julie couldn’t save this chat. Your latest edits are only in this tab.'
          : error.message);
      } finally {
        writes.delete(thread);
      }
      if (!failures.has(thread.id)) onSaved(thread);
    },
  };
}
