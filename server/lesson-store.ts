import { randomUUID } from 'node:crypto';
import type { AtomicWrite, PrepareStatement } from './store.ts';

export type Binding = { field: string; alias: string; value: string };
export type LessonKind = 'binding' | 'definition' | 'preference' | 'fact';
export type Lesson = {
  id: string; conversation: string; topic: string; kind: LessonKind; content: string; evidence: string;
  sourceConversation: string; bindingField: string | null; bindingAlias: string | null; bindingValue: string | null;
  revision: number; updatedAt: number;
};
export type LessonWrite = {
  topic: string; kind: Exclude<LessonKind, 'binding'>; content: string; evidence: string;
  conversation: string; sourceConversation: string;
};
export type Topic = { topic: string; count: number };

const columns = `id, conversation, topic, kind, content, evidence, source_conversation AS "sourceConversation",
  binding_field AS "bindingField", binding_alias AS "bindingAlias", binding_value AS "bindingValue",
  revision, updated_at AS "updatedAt"`;
const visible = "scope = $1 AND (conversation = '' OR conversation = $2)";

export function lessonBinding(lesson: Lesson): Binding | null {
  return lesson.kind === 'binding' && lesson.bindingField && lesson.bindingAlias && lesson.bindingValue
    ? { field: lesson.bindingField, alias: lesson.bindingAlias, value: lesson.bindingValue } : null;
}

export function createLessonStore(prepare: PrepareStatement, atomic: AtomicWrite) {
  const aliases = prepare<Binding>(`SELECT binding_field AS field, binding_alias AS alias, binding_value AS value FROM memory_lessons
    WHERE ${visible} AND kind = 'binding' ORDER BY conversation = '' DESC, updated_at, id`);
  const topics = prepare<Topic>(`SELECT split_part(substring(topic from $4::integer), '/', 1) AS topic, count(*)::bigint AS count
    FROM memory_lessons WHERE ${visible} AND ($3 = '' OR topic LIKE $3 || '/%')
    GROUP BY 1 ORDER BY count DESC, topic LIMIT $5`);
  const index = prepare<Topic>(`SELECT topic, count(*)::bigint AS count FROM memory_lessons WHERE ${visible}
    GROUP BY topic ORDER BY max(updated_at) DESC, topic LIMIT 48`);
  const search = prepare<Lesson>(`SELECT ${columns} FROM memory_lessons WHERE ${visible}
    AND ($3 = '' OR topic = $3 OR topic LIKE $3 || '/%')
    AND ($4 = '' OR to_tsvector('english', topic || ' ' || content) @@ websearch_to_tsquery('english', $4))
    ORDER BY ts_rank(to_tsvector('english', topic || ' ' || content), websearch_to_tsquery('english', $4)) DESC,
      updated_at DESC, id LIMIT $5`);
  const listing = prepare<Lesson>(`SELECT ${columns} FROM memory_lessons WHERE ${visible} ORDER BY updated_at DESC, id LIMIT $3`);
  const count = prepare<{ count: number }>(`SELECT count(*)::bigint AS count FROM memory_lessons WHERE ${visible}`);
  const add = prepare<Lesson>(`INSERT INTO memory_lessons (scope, id, conversation, topic, kind, content, evidence, source_conversation, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING ${columns}`);
  const sameLeaf = prepare<Lesson>(`SELECT ${columns} FROM memory_lessons WHERE scope=$1 AND conversation=$2 AND topic=$3`);
  const revise = prepare<Lesson>(`UPDATE memory_lessons SET content=$4, evidence=$5, source_conversation=$6, updated_at=$7, revision=revision+1
    WHERE ${visible} AND id=$3 AND revision=$8 AND kind <> 'binding' RETURNING ${columns}`);
  const changeBinding = prepare<Lesson>(`UPDATE memory_lessons SET content=$4, evidence=$5, source_conversation=$6, updated_at=$7,
    revision=revision+1, binding_value=$8 WHERE ${visible} AND id=$3 AND revision=$9 AND kind='binding' RETURNING ${columns}`);
  const remove = prepare<Lesson>(`DELETE FROM memory_lessons WHERE ${visible} AND id=$3 AND revision=$4 RETURNING ${columns}`);
  const saveLegacyAlias = prepare(`INSERT INTO aliases (scope,field,alias,value) VALUES ($1,$2,$3,$4)
    ON CONFLICT (scope,field,alias) DO UPDATE SET value=excluded.value`);
  const removeLegacyAlias = prepare('DELETE FROM aliases WHERE scope=$1 AND field=$2 AND alias=$3');
  const upsertBinding = prepare<Lesson>(`INSERT INTO memory_lessons (scope,id,conversation,topic,kind,content,evidence,source_conversation,
    binding_field,binding_alias,binding_value,updated_at) VALUES ($1,$2,$3,$4,'binding',$5,$6,$7,$8,$9,$10,$11)
    ON CONFLICT (scope, id) DO UPDATE SET content=excluded.content, evidence=excluded.evidence, binding_value=excluded.binding_value,
      source_conversation=excluded.source_conversation, updated_at=excluded.updated_at, revision=memory_lessons.revision+1
    RETURNING ${columns}`);

  async function writeBinding(scope: string, binding: Binding, {
    conversation = '', sourceConversation = '', evidence = '', now = Date.now(),
  } = {}) {
    const id = `binding:${conversation ? conversation + ':' : ''}${binding.field}:${binding.alias}`;
    const result = await upsertBinding.get(scope, id, conversation, `entities/${binding.field}`, `${binding.alias} means ${binding.value}`,
      evidence, sourceConversation, binding.field, binding.alias, binding.value, now);
    if (!conversation) await saveLegacyAlias.run(scope, binding.field, binding.alias, binding.value);
    return result;
  }

  return {
    async aliases(scope: string, conversation = '') {
      const rows = await aliases.all(scope, conversation);
      return [...new Map(rows.map(row => [`${row.field}:${row.alias}`, row])).values()];
    },
    topics: (scope: string, conversation: string, prefix = '') => topics.all(scope, conversation, prefix, prefix ? prefix.length + 2 : 1, 24),
    index: (scope: string, conversation: string) => index.all(scope, conversation),
    search: (scope: string, conversation: string, query: string, prefix = '', limit = 12) => search.all(scope, conversation, prefix, query, limit),
    list: (scope: string, conversation: string, limit = 24) => listing.all(scope, conversation, limit),
    count: async (scope: string, conversation: string) => (await count.get(scope, conversation))?.count ?? 0,
    save: (scope: string, lesson: LessonWrite, now: number) => atomic(async () => {
      const created = await add.get(scope, randomUUID(), lesson.conversation, lesson.topic, lesson.kind, lesson.content, lesson.evidence, lesson.sourceConversation, now);
      if (created) return created;
      const existing = await sameLeaf.get(scope, lesson.conversation, lesson.topic);
      return existing?.kind === lesson.kind && existing.content === lesson.content ? existing : undefined;
    }),
    revise: (scope: string, conversation: string, prior: Lesson, content: string, evidence: string, now: number) =>
      atomic(() => revise.get(scope, conversation, prior.id, content, evidence, conversation, now, prior.revision)),
    reviseBinding: (scope: string, conversation: string, prior: Lesson, value: string, evidence: string, now: number) => atomic(async () => {
      const binding = lessonBinding(prior);
      if (!binding) return undefined;
      const saved = await changeBinding.get(scope, conversation, prior.id, `${binding.alias} means ${value}`, evidence, conversation, now, value, prior.revision);
      if (saved && !saved.conversation) await saveLegacyAlias.run(scope, binding.field, binding.alias, value);
      return saved;
    }),
    forget: (scope: string, conversation: string, prior: Lesson) => atomic(async () => {
      const removed = await remove.get(scope, conversation, prior.id, prior.revision);
      if (removed && !removed.conversation) {
        const binding = lessonBinding(removed);
        if (binding) await removeLegacyAlias.run(scope, binding.field, binding.alias);
      }
      return removed;
    }),
    writeBinding,
    rememberBinding: (scope: string, binding: Binding, options: Parameters<typeof writeBinding>[2]) => atomic(() => writeBinding(scope, binding, options)),
  };
}
