import type { TransactionFilters } from '../shared/filters.ts';
import type { ExplorationQuery, ExplorationTerm } from './exploration.ts';
import { isIsoDay } from '../shared/dates.ts';
import type { SalesAnalysis } from './sales-analysis.ts';
import type { Bindings, ParsedIntent, ReportMetric, SalesScope } from './sales-intent.ts';
import { marketByName } from '../shared/markets.ts';

const followUp = /^(?:and|also|only|just|now (?:only|do|use|try)|what about|how about|same|keep|narrow|refine|limit|in|from|on|by|for|above|below|over|under|between|at least|at most|this (?:week|month|quarter|year)|last (?:week|month|quarter|year)|today|yesterday)\b/;
export const referencesAnalysis = /\b(?:(?:(?:the )?(?:very )?same|that|this|previous|(?:the )?(?:first|earlier|original|initial))(?: exact)? (?:comparison|analysis|breakdown|ranking|report|scope|answer|results?))\b/;
export const referencesSubset = /\b(?:of (?:that|those|these|them)|(?:among|within) (?:that|those|these)(?: same)? (?:scope|set|selection|deals|sales|transactions|results))\b/;
const referencesResult = /\b(?:(?:those|these|the same) (?:deals|sales|transactions|results|filters)|the same (?:for|in|by|with)|within (?:that|this) (?:scope|set|selection)|(?:which|what) (?:deal|sale|transaction) was that|(?:keep|leave) (?:the )?rest (?:alone|as is|unchanged))\b/;
const changeConstraint = /^(?:raise|lower|change|adjust|increase|decrease|drop|remove|relax|tighten|set) (?:the |that )?(?:(?:deal size|deal value|sample|amount|revenue) )?(?:cutoff|threshold|minimum|maximum|filter)\b/;
const freshSearch = /\b(?:new (?:query|search)|start (?:over|fresh)|across all (?!currencies\b)|in all (?:regions|countries)|all (?:regions|countries)|all time|regardless of)\b/;
const groupCount = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten)';
const groupNoun = '(?:groups?|customers?|clients?|accounts?|(?:sales )?(?:reps?|representatives?)|regions?|countries|continents|currencies|markets?)';
export const asksForRemainingGroups = new RegExp(
  `^(?:(?:what|who|which) (?:are|were|is|was) |(?:(?:can|could|would) you )?(?:show|list|name|tell) (?:me )?)(?:the (?:(?:other|remaining)(?: ${groupCount})?(?: ${groupNoun})?|rest(?: of (?:them|those|these))?|others))$`,
);

export function queryScope(text: string) {
  if (freshSearch.test(text)) return 'new';
  if (followUp.test(text.replace(/^actually /, '')) || changeConstraint.test(text) || referencesSubset.test(text) || referencesResult.test(text) || referencesAnalysis.test(text) || asksForRemainingGroups.test(text)) return 'refine';
  if (/\binstead$/.test(text) && !/^(?:show|list|find|give me)\b/.test(text)) return 'refine';
  return null;
}

export type ScopedQuery = ParsedIntent & {
  filters: TransactionFilters;
  bindings: Bindings;
  metric?: ReportMetric;
  refined?: boolean;
};

export function refineQuery(previous: ScopedQuery, parsed: ScopedQuery, replaceAmount: boolean): ScopedQuery {
  const filters = { ...previous.filters };
  const next = parsed.filters;
  const bindings = { ...previous.bindings };

  if ('from' in next || 'until' in next) {
    delete filters.from;
    delete filters.until;
  }
  if ((replaceAmount && ('minCents' in next || 'maxCents' in next)) ||
      (next.currency && filters.currency && next.currency !== filters.currency)) {
    delete filters.minCents;
    delete filters.maxCents;
  }
  const nextContinent = next.continent ?? marketByName.get(next.country ?? '')?.continent;
  const oldContinent = filters.continent ?? marketByName.get(filters.country ?? '')?.continent;
  if (nextContinent && oldContinent && nextContinent !== oldContinent) {
    for (const field of ['continent', 'country', 'region'] as const) {
      delete filters[field];
      delete bindings[field];
    }
  } else if (next.country && filters.country && next.country !== filters.country) {
    delete filters.region;
    delete bindings.region;
  }
  for (const field of [...Object.keys(next), ...Object.keys(parsed.bindings)] as (keyof TransactionFilters)[]) {
    delete filters[field];
    if (field in bindings) delete bindings[field as keyof Bindings];
  }

  const newReport = parsed.analysis || parsed.metrics?.length || parsed.preview || parsed.listTransactions;
  let analysis: SalesAnalysis | null | undefined = newReport ? parsed.analysis : previous.analysis;
  if (parsed.analysis?.kind === 'breakdown' && parsed.analysis.groupOnly && previous.analysis?.kind === 'trend') {
    analysis = { ...previous.analysis, group: parsed.analysis.group };
  }
  if (analysis?.kind === 'trend' && analysis.baseline && ('from' in next || 'until' in next) && !(parsed.analysis?.kind === 'trend' && parsed.analysis.baseline)) {
    analysis = { ...analysis, baseline: undefined, equalElapsed: undefined };
  }
  return {
    ...parsed, filters: { ...filters, ...next }, bindings: { ...bindings, ...parsed.bindings },
    analysis,
    metrics: newReport ? parsed.metrics : previous.metrics ?? (previous.metric ? [previous.metric] : undefined),
    preview: newReport ? parsed.preview : previous.preview,
    selection: newReport ? parsed.selection : previous.selection,
    listTransactions: newReport ? parsed.listTransactions : previous.listTransactions,
    refined: true,
  };
}

const midnightDay = (value?: string) => {
  const day = value?.replace(/T00:00:00(?:\.000)?Z$/, '');
  return isIsoDay(day) ? day : null;
};
const lowerBound = <T extends string | number>(a: T | null, b: T | null): T | null =>
  a === null ? b : b === null || a >= b ? a : b;
const upperBound = <T extends string | number>(a: T | null, b: T | null): T | null =>
  a === null ? b : b === null || a <= b ? a : b;
const termKey = (term: ExplorationTerm) => `${term.field}:${term.operator}`;

function intersectTerms(left: ExplorationTerm[], right: ExplorationTerm[]) {
  const terms = new Map(left.map(term => [termKey(term), term]));
  for (const term of right) {
    const old = terms.get(termKey(term));
    if (!old) {
      terms.set(termKey(term), term);
      continue;
    }
    let values: string[];
    switch (term.operator) {
      case 'in': values = old.values.filter(value => term.values.includes(value)); break;
      case 'exclude': values = [...new Set([...old.values, ...term.values])]; break;
      case 'before': values = [upperBound(old.values[0], term.values[0])!]; break;
      case 'atOrAfter': values = [lowerBound(old.values[0], term.values[0])!]; break;
    }
    if (!values.length) return null;
    terms.set(termKey(term), { ...term, values });
  }
  return [...terms.values()];
}

// Only constraints common to every earlier query are safe to inherit automatically.
// A customer-history cutoff describes the buyer, separately from the deal date bounds.
function priorConstraints(previous: SalesScope) {
  const { filters, exploration } = previous;
  if (!exploration) {
    const terms: ExplorationTerm[] = [];
    for (const field of ['region', 'continent', 'country', 'rep', 'customer', 'currency'] as const) {
      if (filters[field]) terms.push({ field, operator: 'in', values: [filters[field]] });
    }
    return { terms, from: midnightDay(filters.from), until: midnightDay(filters.until),
      minCents: filters.minCents ?? null, maxCents: filters.maxCents ?? null, amountBasis: null };
  }
  const [first, ...rest] = exploration.queries;
  if (!first) return null;
  const sameTerm = (a: ExplorationTerm, b: ExplorationTerm) =>
    termKey(a) === termKey(b) && a.values.length === b.values.length && a.values.every(value => b.values.includes(value));
  const common = <K extends 'from' | 'until' | 'minCents' | 'maxCents' | 'amountBasis'>(key: K) =>
    rest.every(query => query[key] === first[key]) ? first[key] ?? null : null;
  const terms = first.terms.filter(term => rest.every(query => query.terms.some(other => sameTerm(term, other))));
  if (exploration.currency) terms.push({ field: 'currency', operator: 'in', values: [exploration.currency] });
  const amountBasis = common('amountBasis');
  const sameBasis = rest.every(query => (query.amountBasis ?? null) === amountBasis);
  return { terms, from: common('from'), until: common('until'),
    minCents: sameBasis ? common('minCents') : null, maxCents: sameBasis ? common('maxCents') : null, amountBasis };
}

export function constrainExplorationSubset(query: ExplorationQuery, previous: SalesScope): ExplorationQuery | null {
  const prior = priorConstraints(previous);
  if (!prior) return query;
  const terms = intersectTerms(query.terms, prior.terms);
  if (!terms) return null;
  const hasPriorAmount = prior.minCents !== null || prior.maxCents !== null;
  const hasNewAmount = query.minCents !== null || query.maxCents !== null;
  if (hasPriorAmount && hasNewAmount && prior.amountBasis !== (query.amountBasis ?? null)) return null;
  return { ...query, terms, from: lowerBound(query.from, prior.from), until: upperBound(query.until, prior.until),
    minCents: lowerBound(query.minCents, prior.minCents), maxCents: upperBound(query.maxCents, prior.maxCents),
    amountBasis: hasPriorAmount ? prior.amountBasis : query.amountBasis };
}
