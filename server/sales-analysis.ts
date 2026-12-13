import { dayMs } from '../shared/dates.ts';
import { transactionViewUrl, type TransactionFilters } from '../shared/filters.ts';
import type { ChatVisual } from '../shared/chat-visual.ts';
import { continentFor, countryFor } from '../shared/markets.ts';
import { rates, usdCents, type Currency, type Transaction } from '../shared/money.ts';
import { salesEvidence, salesFreshness, salesObservedAt } from './sales-explanation.ts';
import { relatedSalesObservation } from './sales-observation.ts';

import type { openStore } from './store.ts';
import type { TraceRecorder } from './telemetry/index.ts';

export type AnalysisGroup = keyof typeof groups;
export type AnalysisMetric = (typeof analysisMetrics)[number];
type DateRange = { from: string; until: string };
type AnalysisTrend = {
  kind: 'trend'; metric: AnalysisMetric; group?: AnalysisGroup; groupPhrase?: string; baseline?: DateRange;
  dateSource?: string; equalElapsed?: boolean; explainChange?: boolean; noteworthy?: boolean; days?: number;
  freshOverview?: boolean; since?: string | null;
};
type AnalysisBreakdown = {
  kind: 'breakdown'; metric: AnalysisMetric; group: AnalysisGroup; groupPhrase?: string;
  limit: number; groupOnly?: boolean; ascending?: boolean;
};
export type SalesAnalysis = AnalysisTrend | AnalysisBreakdown;
type AnalysisStore = Pick<ReturnType<typeof openStore>, 'matchingSales' | 'recentInsights'>;
type Totals = Record<AnalysisMetric, number>;
type Measure = (metric: AnalysisMetric, value: number) => string;
type AnalysisResult = {
  headline: string; details: Array<string | undefined | false>; reason: string; interpretation: string[];
  visual?: ChatVisual; relatedObservation?: string; freshness?: string; evidence?: string[]; counts?: Record<string, number>; steps?: string[];
};

const groups = {
  region: /(?:sales )?(?:regions?|territor(?:y|ies))/,
  continent: /continents?/,
  country: /countr(?:y|ies)|markets?/,
  customer: /customers?|clients?|accounts?|compan(?:y|ies)/,
  rep: /(?:sales )?(?:reps?|representatives?)/,
  currency: /currenc(?:y|ies)/,
};
export const analysisGroups = Object.keys(groups) as AnalysisGroup[];
export const analysisMetrics = ['revenue', 'count', 'average'] as const;
const rankingNumbers = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const rankingLimit = new RegExp(`\\b(?:top|bottom) (\\d+|${rankingNumbers.join('|')})\\b`);
const requestedGroup = analysisGroups.map(field => [
  field, new RegExp(`\\b(?:by|per|across|which|what|(?:top|bottom)(?: (?:\\d+|${rankingNumbers.join('|')}))?) (?:the )?(?:${groups[field].source})\\b(?! matchedentity)`),
] as const);
const trendCues = [
  /\b(?:give (?:me|us) (?:a |the )?(?:rundown|overview)|sales rundown|summari[sz]e (?:our |the )?(?:sales|performance)|something (?:useful|interesting)|what should (?:i|we) (?:know|watch|pay attention to))\b/,
  /\b(?:trends?|trending|trended|week over week|month over month)\b/,
  /\b(?:how are we (?:doing|performing)|how have we been doing|are we (?:up|down))\b/,
  /\bwhat(?: s| is| has| have| was| were)? (?:changed|changing|going on|happening|happened|driving|moving|standing out|stood out)\b/,
  /\b(?:(?:biggest|largest) (?:movers|changes|swings)|anything (?:changing|interesting|unusual|notable|wrong))\b/,
  /\b(?:sales|business|revenue) (?:doing|performing|looking|up|down|picking up|slowing down|going up|going down)\b/,
  /\b(?:sales|revenue|deals) (?:performance|growth|decline|change|rise|fall|grow|drop|increase|decrease)\b/,
  /\b(?:rise|fall|growth|drop|increase|decrease) in (?:sales|revenue|deals)\b/,
];
const periodComparison = /\b(?:vs\.?|versus|compar(?:e|ed) (?:with|to)|compared? (?:with|to)|against|relative to)\s+/i;

export function analysisIntent(text: string, message: string, parseDates: (source: string) => Partial<DateRange> | null | undefined, hasPrior: boolean): SalesAnalysis | null {
  const [requested, pattern] = requestedGroup.find(([, pattern]) => pattern.test(text)) ?? [];
  const peopleRanking = /\bwho (?:is )?(?:doing (?:well|best|poorly)|struggling|performing (?:best|worst)|leading)\b/.test(text);
  const group = requested ?? (peopleRanking ? 'rep' : undefined);
  const groupPhrase = pattern && text.match(pattern)?.[0];
  const metric = /\b(?:avg|average|mean) (?:deal|transaction|sale)\b/.test(text) ? 'average'
    : /\b(?:how many|(?:count|number|volume) of (?:deals?|sales|transactions?)|(?:deal|transaction|sales) (?:count|volume)|(?:most|fewest) (?:deals|sales|transactions))\b/.test(text)
      ? 'count' : 'revenue';
  const comparison = message.match(periodComparison) ??
    (/^\s*(?:please |can you )?compare\b/i.test(message) ? message.match(/\b(?:to|with|and)\s+/i) : null);
  if (comparison) {
    const start = message.slice(0, comparison.index);
    const end = message.slice((comparison.index ?? 0) + comparison[0].length);
    const current = parseDates(start);
    const baseline = parseDates(end);
    const priorCalendar = end.match(/^last (week|month|quarter|year)[\s?.!]*$/i)?.[1].toLowerCase();
    if (current && baseline?.from && baseline.until &&
        /^(?:the |on |in )*(?:today|yesterday|(?:this|last) (?:week|month|quarter|year)|(?:last|past) \d{1,3} (?:days|hours)|\d{4}-\d{2}-\d{2})(?: (?:to|through|and) \d{4}-\d{2}-\d{2})?[\s?.!]*$/i.test(end)) {
      if (current.from && current.until) return { kind: 'trend', group, groupPhrase, metric, baseline: { from: baseline.from, until: baseline.until }, dateSource: start };
      if (!Object.keys(current).length && priorCalendar) {
        return { kind: 'trend', group, groupPhrase, metric, baseline: { from: baseline.from, until: baseline.until }, equalElapsed: true, dateSource: `this ${priorCalendar}` };
      }
    }
  }
  const entityOverview = /^\s*(?:how (?:is )?matchedentity|how (?:does|did) matchedentity (?:look|do|perform)|what (?:is )?(?:going on|happening) with matchedentity)\s*$/.test(text);
  const explainChange = /\bwhy\b.*\b(?:sales|revenue|deals)\b/.test(text) && /\b(?:up|down|grow|growing|rise|rising|fall|falling|changed|change|increase|increasing|decrease|decreasing|decline|declining)\b/.test(text);
  const initialEntityQuestion = !hasPrior && /^\s*(?:what|how) about matchedentity\s*$/.test(text);
  if (entityOverview || initialEntityQuestion || explainChange || trendCues.some(cue => cue.test(text))) {
    const noteworthy = /\b(?:anything (?:interesting|unusual|notable)|something (?:interesting|useful)|what should (?:i|we) (?:know|watch|pay attention to))\b/.test(text);
    return { kind: 'trend', group, groupPhrase, metric, explainChange, noteworthy, days: /\bmonth over month\b/.test(text) ? 30 : 7 };
  }
  if (group && (peopleRanking || /\b(?:by|per|rank|top|bottom|highest|lowest|most|least|best|worst|fewest|leading)\b/.test(text))) {
    const requested = text.match(rankingLimit)?.[1];
    const limit = requested ? Number(requested) || rankingNumbers.indexOf(requested) + 1 : 5;
    return { kind: 'breakdown', group, groupPhrase, metric, limit: Math.min(10, Math.max(1, limit)),
      groupOnly: /^(?:(?:and|also|now) )?(?:by|per) /.test(text.trim()),
      ascending: /\b(?:bottom|lowest|fewest|least|worst|struggling|poorly)\b/.test(text) };
  }
  return null;
}

export function periodFilters(filters: TransactionFilters, analysis: Pick<AnalysisTrend, 'days' | 'baseline' | 'equalElapsed'>, now: Date) {
  const { from, until, ...dimensions } = filters;
  const endOfData = now.getTime() + 1;
  const end = until ? Math.min(Date.parse(until), endOfData) : endOfData;
  const start = from ? Date.parse(from) : end - (analysis.days ?? 7) * dayMs;
  const duration = end - start;
  const window = (start: number, end: number) => ({ ...dimensions, from: new Date(start).toISOString(), until: new Date(end).toISOString() });
  if (!analysis.baseline) return { current: window(start, end), previous: window(start - Math.max(0, duration), start) };
  const baselineStart = Date.parse(analysis.baseline.from);
  const baselineEnd = Math.min(Date.parse(analysis.baseline.until), endOfData);
  const elapsed = Math.max(0, Math.min(duration, baselineEnd - baselineStart));
  return analysis.equalElapsed
    ? { current: window(start, start + elapsed), previous: window(baselineStart, baselineStart + elapsed) }
    : { current: window(start, end), previous: window(baselineStart, baselineEnd) };
}

export function totals(rows: readonly Transaction[], native?: boolean | string): Totals {
  const revenue = rows.reduce((total, row) => total + (native ? row.amountCents : usdCents(row)), 0);
  return { revenue, count: rows.length, average: rows.length ? Math.round(revenue / rows.length) : 0 };
}

export function groupedTotals(rows: readonly Transaction[], group: AnalysisGroup, native?: boolean | string) {
  const buckets = Map.groupBy(rows, row => {
    if (group === 'country') return countryFor(row) || 'Unassigned';
    if (group === 'continent') return continentFor(row) || 'Unassigned';
    return row[group];
  });
  return new Map([...buckets].map(([name, bucket]) => [name, totals(bucket, native)]));
}

export function revenueContributions(current: Totals, baseline: Totals) {
  if (!current.count || !baseline.count) return null;
  const countEffect = Math.round((current.count - baseline.count) * baseline.revenue / baseline.count);
  return { countEffect, sizeEffect: current.revenue - baseline.revenue - countEffect };
}

const numeric = new Intl.NumberFormat('en-US');
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const utcDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric',
});
const utcTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const periodLabel = ({ from, until }: DateRange) => {
  const start = Date.parse(from), end = Date.parse(until);
  if (end - start < dayMs) return `${utcTime.formatRange(start, end)} UTC`;
  return `${utcDate.formatRange(start, end - 1)} (UTC)`;
};
const metricLabels = { revenue: 'Revenue', count: 'Deal count', average: 'Average deal size' };
const groupLabels = {
  region: ['region', 'regions'], continent: ['continent', 'continents'], country: ['country', 'countries'],
  customer: ['customer', 'customers'], rep: ['sales rep', 'sales reps'], currency: ['currency', 'currencies'],
};
const escaped = (text: string) => text.replace(/[\\`*_<>[\]]/g, '\\$&').replace(/[\r\n]+/g, ' ');
const link = (label: string, filters: TransactionFilters) => `[${label}](${transactionViewUrl(filters)})`;
const scopeLabel = (filters: TransactionFilters) => {
  const parts = analysisGroups.filter(field => filters[field]).map(field => filters[field]);
  if (filters.minCents !== undefined || filters.maxCents !== undefined) {
    const bound = (cents: number | undefined) => numeric.format((cents ?? 0) / 100);
    parts.push(filters.minCents === undefined ? `up to ${bound(filters.maxCents)} per deal`
      : filters.maxCents === undefined ? `${bound(filters.minCents)} or more per deal`
        : `${bound(filters.minCents)}–${bound(filters.maxCents)} per deal`);
  }
  return parts.length ? parts.join(' · ') : 'All sales';
};

async function trendReply(store: AnalysisStore, filters: TransactionFilters, analysis: AnalysisTrend, now: Date, measure: Measure): Promise<AnalysisResult> {
  const { current, previous } = periodFilters(filters, analysis, now);
  if (current.from >= current.until || previous.from >= previous.until) {
    return { headline: 'That period has no elapsed time to compare.', details: [], interpretation: ['Compare recorded sales periods', scopeLabel(filters)], reason: 'The requested period starts after the current data cutoff.' };
  }

  const [currentRows, previousRows] = await Promise.all([store.matchingSales(current), store.matchingSales(previous)]);
  const recent = totals(currentRows, filters.currency);
  const earlier = totals(previousRows, filters.currency);
  const describe = (metric: AnalysisMetric, emphasizeLabel = false) => {
    const label = emphasizeLabel ? `**${metricLabels[metric]}**` : metricLabels[metric];
    const present = recent[metric], prior = earlier[metric];
    const currentValue = measure(metric, present), previousValue = measure(metric, prior);
    const emphasize = (value: string) => emphasizeLabel ? value : '**' + value + '**';
    if (metric === 'average' && (!recent.count || !earlier.count)) {
      if (!recent.count && !earlier.count) return 'Neither period had deals to calculate an average.';
      return recent.count ? `${label} was ${currentValue}. The previous period had no deals.`
        : `There were no deals in the current period. The previous average was ${previousValue}.`;
    }
    const delta = present - prior;
    if (!delta) return `${label} held steady at ${emphasize(currentValue)}.`;
    const direction = delta > 0 ? 'rose' : 'fell';
    const shift = prior ? ` ${emphasize(percent.format(Math.abs(delta) / prior))}` : '';
    return `${label} ${direction}${shift}, from ${previousValue} to ${emphasize(currentValue)}.`;
  };

  const group = analysis.group ?? 'region';
  const groupNow = groupedTotals(currentRows, group, filters.currency);
  const groupBefore = groupedTotals(previousRows, group, filters.currency);
  const contributionMetric = analysis.metric === 'count' ? 'count' : 'revenue';
  const changes = [...new Set([...groupNow.keys(), ...groupBefore.keys()])].map(name => {
    const present = groupNow.get(name)?.[contributionMetric] ?? 0;
    const prior = groupBefore.get(name)?.[contributionMetric] ?? 0;
    return { name, present, prior, delta: present - prior };
  }).filter(item => item.delta).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name, 'en'));
  const movers = analysis.group ? changes.slice(0, 3)
    : [changes.find(change => change.delta > 0), changes.find(change => change.delta < 0)]
      .filter((item): item is (typeof changes)[number] => item !== undefined).sort((left, right) => Math.abs(right.delta) - Math.abs(left.delta));
  const drivers = movers.map(({ name, present, prior, delta }) => {
    const direction = delta > 0 ? 'rose' : 'fell';
    const amount = measure(contributionMetric, Math.abs(delta));
    return `- **${escaped(name)}** ${contributionMetric === 'count' ? 'deal count' : 'revenue'} ${direction} by ${amount}, from ${measure(contributionMetric, prior)} to ${measure(contributionMetric, present)}.`;
  });

  let recentActivity, freshness;
  if (analysis.freshOverview) {
    const since = analysis.since;
    const newRows = since ? currentRows.filter(row => row.date > since) : currentRows;
    if (analysis.since) {
      freshness = newRows.length
        ? `Since the previous check, ${newRows.length} new ${newRows.length === 1 ? 'deal was' : 'deals were'} recorded in this period.`
        : 'There are no new deals in this period since the previous check.';
    }
    const [latest] = newRows;
    if (latest) {
      const amount = measure('revenue', filters.currency ? latest.amountCents : usdCents(latest));
      const denomination = !filters.currency && latest.currency !== 'USD' ? ' in USD equivalents' : '';
      const newest = `The latest recorded deal in this period was ${amount}${denomination} in ${escaped(latest.region)}.`;
      recentActivity = [freshness, newest].filter(Boolean).join(' ');
    }
  }
  recentActivity ||= freshness;
  const evidence = recentActivity ? [recentActivity] : [];
  let revenueDrivers;
  const contributions = revenueContributions(recent, earlier);
  if (contributions) {
    const { countEffect, sizeEffect } = contributions;
    const signed = (value: number) => value < 0 ? `−${measure('revenue', -value)}` : `+${measure('revenue', value)}`;
    revenueDrivers = `At the earlier average deal size, the change in deal count accounts for ${signed(countEffect)}. The change in average deal size accounts for ${signed(sizeEffect)}.`;
    evidence.push(revenueDrivers);
  }
  const totalChange = recent[contributionMetric] - earlier[contributionMetric];
  if (totalChange) {
    for (const { name, delta } of movers) {
      if (Math.sign(delta) === Math.sign(totalChange)) {
        evidence.push(`${escaped(name)} accounted for ${percent.format(delta / totalChange)} of the net ${metricLabels[contributionMetric].toLowerCase()} change.`);
      }
    }
  }
  const currentIds = new Set(currentRows.map(row => row.id));
  const notable = analysis.noteworthy && (await store.recentInsights()).find(insight => currentIds.has(insight.id));
  const insight = notable && `A recorded alert flagged a ${numeric.format(Math.abs(notable.percent))}% ${notable.percent > 0 ? 'rise' : 'fall'} in ${escaped(notable.region)} ${notable.currency} average deal size. ${link('View the triggering transaction', { transactionId: notable.id })}.`;
  const hasDeals = recent.count || earlier.count;
  const scope = scopeLabel(filters);
  const coverage = scope === 'All sales' ? 'Both periods include all sales.' : `Both periods use the same filters (${escaped(scope)}).`;
  const headline = hasDeals ? describe(analysis.metric) : 'No deals were recorded in either period.';
  const metrics = analysisMetrics.filter(metric => metric !== analysis.metric).map(metric => `- ${describe(metric, true)}`);
  return {
    headline, evidence, freshness,
    relatedObservation: relatedSalesObservation(currentRows, Boolean(filters.currency), { scope: 'In the current period' }),
    counts: { count: recent.count, baselineCount: earlier.count },
    steps: [
      'Looked up sales for the current period.',
      'Looked up sales for the comparison period.',
      'Compared revenue, deal count, and average deal size.',
      ...(analysis.group ? [`Grouped the results by ${analysis.group}.`] : []),
    ],
    interpretation: [analysis.group
      ? `Compare sales over time by ${groupLabels[group][0]}`
      : 'Compare revenue, deal count, and average deal size'],
    details: [
      recentActivity,
      hasDeals ? ['### Other metrics', metrics.join('\n')].join('\n\n') : '',
      drivers.length ? [`### Changes by ${groupLabels[group][0]}`, drivers.join('\n')].join('\n\n') : '',
      analysis.explainChange ? revenueDrivers : '',
      insight,
      [
        '### Periods compared',
        `${coverage}${hasDeals && !filters.currency ? ' Amounts are in USD equivalents.' : ''}`,
        [
          `- ${link('Current period transactions', current)} cover ${periodLabel(current)}.`,
          `- ${link('Comparison period transactions', previous)} cover ${periodLabel(previous)}.`,
        ].join('\n'),
      ].join('\n\n'),
    ],
    reason: `Compared two transaction windows in UTC. Calculated revenue, deal count, and average deal size from matching records.${filters.currency ? '' : ' Used fixed demo exchange rates for USD equivalents.'}`,
  };
}

async function breakdownReply(store: AnalysisStore, filters: TransactionFilters, analysis: AnalysisBreakdown, now: Date, measure: Measure): Promise<AnalysisResult> {
  const { group, metric, limit, ascending } = analysis;
  const cutoff = new Date(now.getTime() + 1).toISOString();
  const activeFilters = !filters.until || Date.parse(filters.until) > Date.parse(cutoff)
    ? { ...filters, until: cutoff } : filters;
  const rows = await store.matchingSales(activeFilters);
  const buckets = [...groupedTotals(rows, group, filters.currency)];
  buckets.sort(([left, a], [right, b]) => (ascending ? 1 : -1) * (a[metric] - b[metric]) || left.localeCompare(right, 'en'));
  const shown = buckets.slice(0, limit);
  const [singular, plural] = groupLabels[group];
  const metricLabel = metricLabels[metric].toLowerCase();
  const order = ascending ? 'lowest' : 'highest';
  const headline = !shown.length ? 'No deals match that breakdown.'
    : shown.length === 1 ? `Here is the ${singular} with the ${order} ${metricLabel}.`
      : `Here are the ${shown.length} ${plural} with the ${order} ${metricLabel}.`;
  const list = shown.map(([name, metrics], index) => {
    const value = measure(metric, metrics[metric]);
    const result = metric === 'revenue' ? `recorded ${value} in revenue`
      : metric === 'count' ? `closed ${value} ${metrics.count === 1 ? 'deal' : 'deals'}`
        : `had an average deal size of ${value}`;
    return `${index + 1}. **${escaped(name)}** ${result}.`;
  });
  const scope = scopeLabel(filters);
  const coverage = scope === 'All sales' ? 'The ranking covers all sales' : `The ranking uses the selected filters (${escaped(scope)})`;
  const range = [filters.from && `from ${filters.from}`, filters.until && `before ${filters.until}`].filter(Boolean).join(' ');
  const currency = (Object.keys(rates) as Currency[]).find(code => code === filters.currency);
  const title = [metricLabels[metric], singular].map(text => text.replace(/\b[a-z]/g, letter => letter.toUpperCase())).join(' by ');
  const visual: ChatVisual | undefined = shown.length < 3 ? undefined : {
    kind: 'bar', title, scope: [scope, range].filter(Boolean).join(' · '),
    points: shown.map(([label, totals]) => ({ label, value: totals[metric] })),
    ...(metric !== 'count' && { currency: currency ?? 'USD', usdEquivalent: !currency }),
    ...(buckets.length > shown.length && { truncated: true }),
  };
  return {
    headline, visual,
    relatedObservation: relatedSalesObservation(rows, Boolean(filters.currency), { groupBy: [group] }),
    counts: { count: rows.length, groups: buckets.length },
    steps: ['Looked up sales for the requested scope.', `Ranked the ${plural} by ${metricLabel}.`],
    interpretation: [`Rank ${plural} by ${metricLabel}`],
    details: [
      list.join('\n'),
      `${coverage} ${range || 'across all recorded dates'}.${shown.length && metric !== 'count' && !filters.currency ? ' Amounts are in USD equivalents.' : ''}`,
      link('View matching transactions', activeFilters),
    ],
    reason: `Grouped matching transactions by ${group} and ranked by ${metricLabels[metric].toLowerCase()}.${metric !== 'count' && !filters.currency ? ' Used fixed demo exchange rates for USD equivalents.' : ''}`,
  };
}

export function trendWithFreshness(analysis: SalesAnalysis | null | undefined, text: string, since?: string | null) {
  const updates = /\b(?:new (?:observations?|insights?|developments?)|anything new|(?:what s|what is) new|since (?:the |our )?(?:last|previous) (?:check|update)|since (?:you|we|i) last (?:checked|looked))\b/;
  if (analysis?.kind !== 'trend' || !updates.test(text)) return analysis;
  return { ...analysis, freshOverview: true, since };
}

export async function answerSalesAnalysis(
  store: AnalysisStore, { filters, analysis, id }: { filters: TransactionFilters; analysis: SalesAnalysis; id?: string },
  now: Date, record: TraceRecorder,
) {
  const currency = filters.currency ?? 'USD';
  const money = new Intl.NumberFormat('en-US', {
    style: 'currency', currency, currencyDisplay: currency === 'USD' ? 'symbol' : 'code',
  });
  const measure: Measure = (metric, value) => (metric === 'count' ? numeric.format(value) : money.format(value / 100)).replaceAll('\u00a0', ' ');
  const { headline, details, reason, counts, interpretation, relatedObservation, visual, freshness, evidence = [], steps } = await (analysis.kind === 'trend'
    ? trendReply(store, filters, analysis, now, measure)
    : breakdownReply(store, filters, analysis, now, measure));
  if (counts) record(counts);
  return {
    [salesEvidence]: evidence,
    [salesFreshness]: freshness,
    [salesObservedAt]: now.toISOString(),
    kind: 'note', turnId: id, confidence: 'High', message: headline.replaceAll('**', ''), interpretation,
    relatedObservation, ...(visual && { visual }), markdown: [headline, ...details].filter(Boolean).join('\n\n'),
    trace: { route: 'Sales analysis', reason, ...(steps && { steps }) },
  };
}
