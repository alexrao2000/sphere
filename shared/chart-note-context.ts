export const chartNoteStorageKey = 'salesroom.chartNotes';
const maxNotes = 8;
const dayMs = 86_400_000;
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const categoryGroups = new Set(['region', 'continent', 'country', 'customer', 'rep']);
const dateWords = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?\b/gi;
const metrics = { revenue: 'Revenue', count: 'Transactions', average: 'Average deal size' };
const formatDay = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
export interface ChartNoteExcerpt { label: string; details: string; text: string }
export interface ChartNoteContext { excerpts: ChartNoteExcerpt[]; total: number; notesOnly: boolean }

const normalize = (text: unknown) => String(text).normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim();

function decode(key: string, text: unknown) {
  if (typeof text !== 'string' || !text.trim() || text.length > 240) return;
  let parts: unknown;
  try { parts = JSON.parse(key); } catch { return; }
  if (!Array.isArray(parts) || parts.length !== 8) return;
  const [group, metric, period, zoom, continent, region, country, value] = parts;
  if (typeof value !== 'string' || !value || typeof metric !== 'string' || !Object.hasOwn(metrics, metric)) return;
  const metricLabel = metrics[metric as keyof typeof metrics];
  const daily = group === 'customer-day';
  const time = group === 'week' || group === 'month';
  if (!daily && !time && !categoryGroups.has(group)) return;
  const day = daily ? value.slice(0, 10) : time ? value : '';
  const start = Date.parse(day);
  if ((daily || time) && (!isoDay.test(day) || !Number.isFinite(start))) return;
  const label = daily ? value.slice(11) : time ? (group === 'week' ? 'Week of ' : 'Month of ') + formatDay.format(start) : value;
  const targets: Record<string, string> = {};
  for (const [field, target] of Object.entries({ continent, region, country })) {
    if (typeof target === 'string') targets[field] = target;
  }
  if (daily) targets.customer = label;
  else if (!time) targets[group] = label;
  const location = [country, region, country ? '' : continent].filter(item => typeof item === 'string' && item && item !== label);
  const interval = typeof period === 'string' && /^\d+$/.test(period) ? 'Last ' + period + ' weeks'
    : period === 'all' ? 'All time' : period === 'year' ? 'Year to date' : '';
  const zoomEnd = Date.parse(zoom?.until);
  const zoomLabel = isoDay.test(zoom?.from) && isoDay.test(zoom?.until) && Number.isFinite(zoomEnd)
    ? zoom.from + ' – ' + new Date(zoomEnd - dayMs).toISOString().slice(0, 10) : '';
  const details = [daily && formatDay.format(start), metricLabel, ...location, !daily && !time && (zoomLabel || interval)].filter(Boolean).join(' · ');
  const end = group === 'month' ? Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 1)
    : start + dayMs * (group === 'week' ? 7 : 1);
  return { key, metric: metricLabel, targets, start, end, excerpt: { label, details, text } };
}

type DecodedNote = NonNullable<ReturnType<typeof decode>>;

function dateMatches(note: DecodedNote, dates: readonly string[], range: RegExpMatchArray | null) {
  if (!dates.length && !range) return true;
  if (range && Number.isFinite(note.start)) return note.start <= Date.parse(range[2]) && Date.parse(range[1]) < note.end;
  if (!Number.isFinite(note.start)) return false;
  const year = new Date(note.start).getUTCFullYear();
  return dates.some(date => {
    const plain = date.replace(/(\d)(?:st|nd|rd|th)\b/i, '$1');
    const day = Date.parse(isoDay.test(plain) ? plain : (/\d{4}/.test(plain) ? plain : plain + ' ' + year) + ' UTC');
    return note.start <= day && day < note.end;
  });
}

function namedFeatures(candidates: readonly DecodedNote[], query: string) {
  const found = candidates.flatMap(note => Object.entries(note.targets)
    .filter(([, value]) => typeof value === 'string' && value)
    .map(([field, value]) => [field, ' ' + normalize(value) + ' '] as const)
    .filter(([, value]) => query.includes(value)));
  const names = [...new Set(found.map(([, value]) => value))];
  const fields = new Map<string, Set<string>>();
  for (const [field, value] of found) {
    if (names.some(other => other !== value && other.includes(value) && !query.replaceAll(other, ' ').includes(value))) continue;
    let values = fields.get(field);
    if (!values) fields.set(field, values = new Set());
    values.add(value);
  }
  return [...fields];
}

export function findChartNotes(stored: Record<string, unknown> | undefined, message: string, pointKeys: readonly string[] = []): ChartNoteContext | undefined {
  const notesRequested = /\b(?:notes?|annotations?)\b/i.test(message) &&
    !/\b(?:how (?:do|can|should)|add|create|write|edit|save|remove|delete|where)\b/i.test(message);
  const chartOverview = /\bactivity chart\b/i.test(message) &&
    !/\b(?:for|in|from|by)\s+\S+/i.test(message);
  const allNotes = /^(?:(?:please )?(?:(?:show|list|find)(?: me)?|what|any)\s+)?(?:all |every |some |any )?(?:saved |chart )*(?:notes?|annotations?)(?:\s+(?:are there|do (?:we|you) have))?[?.!]*$/i.test(message.trim());
  const noteMetric = message.match(/\b(?:notes?|annotations?) (?:about|for|on) (?:the )?(revenue|transactions|average deal size)(?: (?:chart|metric))?[?.!]*$/i)?.[1];
  const notesOnly = notesRequested && !/\b(?:and|alongside|with notes)\b/i.test(message);
  if (!pointKeys.length && !message.trim()) return;
  const range = message.match(/\b(\d{4}-\d{2}-\d{2})\s+(?:to|through)\s+(\d{4}-\d{2}-\d{2})\b/i);
  const dates = [...message.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g), ...message.matchAll(dateWords)].map(match => match[0]);
  const query = ' ' + normalize(message) + ' ';
  const candidates = Object.entries(stored ?? {}).reverse().map(([key, text]) => decode(key, text)).filter(note => note !== undefined);
  const scopedOnly = pointKeys.length > 0;
  const named = scopedOnly ? [] : namedFeatures(candidates, query);
  const excerpts = [];
  let total = 0;
  for (const note of candidates) {
    const matchesFeature = named.length ? named.every(([field, values]) => values.has(' ' + normalize(note.targets[field] ?? '') + ' '))
      : allNotes || chartOverview || note.metric.toLowerCase() === noteMetric?.toLowerCase() ||
        (notesRequested && dates.length && !/\b(?:for|about|in|by)\s/i.test(message));
    const matched = scopedOnly ? pointKeys.includes(note.key) : matchesFeature && dateMatches(note, dates, range);
    if (!matched) continue;
    total++;
    if (excerpts.length < maxNotes) excerpts.push(note.excerpt);
  }
  if (notesRequested || excerpts.length) return { excerpts, total, notesOnly };
}

export function validChartNotes(value: unknown): value is ChartNoteContext {
  if (!value || typeof value !== 'object') return false;
  const { excerpts, total, notesOnly } = value as Record<string, unknown>;
  if (!Array.isArray(excerpts) || excerpts.length > maxNotes ||
      typeof total !== 'number' || !Number.isSafeInteger(total) || total < excerpts.length ||
      typeof notesOnly !== 'boolean') return false;
  return excerpts.every(note => note && typeof note.label === 'string' && note.label.length <= 180 &&
    typeof note.details === 'string' && note.details.length <= 250 &&
    typeof note.text === 'string' && note.text.length <= 240 && note.text.trim());
}
