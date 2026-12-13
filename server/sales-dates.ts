import { dayMs, isIsoDay, isoDay, utcWeekStart } from '../shared/dates.ts';
import type { TransactionFilters } from '../shared/filters.ts';

type DateFilter = Pick<TransactionFilters, 'from' | 'until'>;

const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthPattern = months.map(name => name.length > 3 ? `${name}|${name.slice(0, 3)}` : name).join('|');
const namedDate = new RegExp(`\\b(${monthPattern})\\b\\.?(?:[ \\t]+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d))?(?:[ ,]+(\\d{4})(?!\\d))?`, 'gi');

export function isNamedMonth(value: string) {
  return months.some(name => value === name || value === name.slice(0, 3));
}

function monthStart(year: number, month: number, date = 1) {
  const result = new Date(Date.UTC(year, month, date));
  return result.getUTCMonth() === month && result.getUTCDate() === date ? result : null;
}

function namedWindow(name: string, year: string | undefined, date: string | null | undefined, now: Date) {
  const month = months.findIndex(value => value.startsWith(name.toLowerCase()));
  const calendarYear = year ? Number(year) : now.getUTCFullYear() - Number(month > now.getUTCMonth());
  const start = monthStart(calendarYear, month, Number(date ?? 1));
  if (!start) return null;
  const end = date ? new Date(start.getTime() + dayMs) : new Date(Date.UTC(calendarYear, month + 1, 1));
  return { from: isoDay(start), until: isoDay(end) };
}

const monthPair = new RegExp(
  `\\b(${monthPattern})\\b\\.?(?: +([0-9]{4}))? +(?:to|vs\\.?|versus|and|compared (?:with|to)) +(${monthPattern})\\b\\.?(?: +([0-9]{4}))?`,
  'gi',
);

export function namedMonthComparison(message: string, now: Date) {
  const pairs = [...message.matchAll(monthPair)];
  if (pairs.length !== 1) return null;
  const [[, first, firstYear, second, secondYear]] = pairs;
  const windows = [namedWindow(first, firstYear, null, now), namedWindow(second, secondYear, null, now)];
  if (!windows.every(window => window !== null) || windows[0].from === windows[1].from) return null;
  return windows.sort((a, b) => b.from.localeCompare(a.from));
}

export function namedDateFilter(message: string, now: Date): DateFilter | null | undefined {
  const matches = [...message.matchAll(namedDate)].filter(match => match[2] || match[3] ||
    /\b(?:in|from|during|for|since|before|after|through|thru|to|this|last)\s+(?:the\s+)?$/i.test(message.slice(0, match.index)) ||
    (match[1][0] === match[1][0].toUpperCase() && match[1].toLowerCase() !== 'may'));
  if (!matches.length || matches.length > 2) return undefined;
  if (matches.length === 2 && !/^\s*(?:to|through|thru|and|[-–—])\s*$/i.test(
    message.slice(matches[0].index + matches[0][0].length, matches[1].index))) return undefined;

  const windows = matches.map(([, name, date, year]) => namedWindow(name, year, date, now));
  if (!windows.every(window => window !== null)) return null;
  if (windows.length === 2) {
    return windows[0].from < windows[1].until ? { from: windows[0].from, until: windows[1].until } : null;
  }
  const [window] = windows;
  const prefix = message.slice(0, matches[0].index);
  if (/\bbefore\s*$/i.test(prefix)) return { until: window.from };
  if (/\bafter\s*$/i.test(prefix)) return { from: window.until };
  if (/\bsince\s*$/i.test(prefix)) return { from: window.from };
  if (/\b(?:through|thru)\s*$/i.test(prefix)) return { until: window.until };
  return window;
}

export function dateFilter(message: string, now: Date): DateFilter | null {
  const hours = message.match(/\b(?:last|past) (?:(\d{1,3})\s+)?hours?\b/i);
  if (hours) {
    const count = Number(hours[1] ?? 1);
    return count ? {
      from: new Date(now.getTime() - count * 3600000).toISOString(),
      until: new Date(now.getTime() + 1).toISOString(),
    } : null;
  }
  const iso = message.match(/\b(\d{4}-\d{2}-\d{2})\b/g) ?? [];
  const [first, second] = iso;
  if (first) {
    if (iso.some(value => !isIsoDay(value))) return null;
    const after = /\bafter\b/i.test(message);
    const before = /\bbefore\b/i.test(message);
    if (iso.length === 2 && second) {
      const until = isoDay(Date.parse(second) + dayMs);
      return first <= second ? { from: first, until } : null;
    }
    const next = isoDay(Date.parse(first) + dayMs);
    if (after) return { from: next };
    if (before) return { until: first };
    if (/\bthrough\b/i.test(message)) return { until: next };
    if (/\bsince\b/i.test(message)) return { from: first };
    return { from: first, until: next };
  }
  const named = namedDateFilter(message, now);
  if (named !== undefined) return named;
  const relative = message.match(/\b(today|yesterday|(?:this|last) (?:week|month|quarter|year)|(?:last|past) (\d{1,3}) days)\b/i);
  if (!relative) return {};
  const today = Date.parse(isoDay(now));
  const period = relative[1].toLowerCase();
  const date = (time: number, days: number) => isoDay(time + days * dayMs);
  if (period === 'today') return { from: date(today, 0), until: date(today, 1) };
  if (period === 'yesterday') return { from: date(today, -1), until: date(today, 0) };
  if (relative[2]) {
    const count = Number(relative[2]);
    return count > 0 ? { from: date(today, 1 - count), until: date(today, 1) } : null;
  }
  if (!period.endsWith('week')) {
    const year = now.getUTCFullYear();
    const months = period.endsWith('year') ? 12 : period.endsWith('quarter') ? 3 : 1;
    const month = Math.floor(now.getUTCMonth() / months) * months;
    const offset = period.startsWith('last') ? -months : 0;
    return {
      from: isoDay(Date.UTC(year, month + offset, 1)),
      until: isoDay(Date.UTC(year, month + offset + months, 1)),
    };
  }
  const monday = utcWeekStart(now);
  return period.startsWith('last') ? { from: date(monday, -7), until: date(monday, 0) }
    : { from: date(monday, 0), until: date(monday, 7) };
}
