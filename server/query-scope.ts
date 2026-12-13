import type { TransactionFilters } from '../shared/filters.ts';
import type { SalesAnalysis } from './sales-analysis.ts';
import type { Bindings, ParsedIntent, ReportMetric } from './sales-intent.ts';
import { marketByName } from '../shared/markets.ts';

const followUp = /^(?:and|also|only|just|now (?:only|do|use|try)|what about|how about|same|keep|narrow|refine|limit|in|from|on|by|for|above|below|over|under|between|at least|at most|this (?:week|month|quarter|year)|last (?:week|month|quarter|year)|today|yesterday)\b/;
export const referencesAnalysis = /\b(?:(?:(?:the )?(?:very )?same|that|this|previous|(?:the )?(?:first|earlier|original|initial))(?: exact)? (?:comparison|analysis|breakdown|ranking|report|scope|answer|results?))\b/;
const referencesResult = /\b(?:of (?:that|those|these|them)|(?:those|these|the same) (?:deals|sales|transactions|results|filters)|the same (?:for|in|by|with)|within (?:that|this) (?:scope|set|selection)|(?:which|what) (?:deal|sale|transaction) was that|(?:keep|leave) (?:the )?rest (?:alone|as is|unchanged))\b/;
const changeConstraint = /^(?:raise|lower|change|adjust|increase|decrease|drop|remove|relax|tighten|set) (?:the |that )?(?:(?:deal size|deal value|sample|amount|revenue) )?(?:cutoff|threshold|minimum|maximum|filter)\b/;
const freshSearch = /\b(?:new (?:query|search)|start (?:over|fresh)|across all (?!currencies\b)|in all (?:regions|countries)|all (?:regions|countries)|all time|regardless of)\b/;
const groupCount = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten)';
const groupNoun = '(?:groups?|customers?|clients?|accounts?|(?:sales )?(?:reps?|representatives?)|regions?|countries|continents|currencies|markets?)';
export const asksForRemainingGroups = new RegExp(
  `^(?:(?:what|who|which) (?:are|were|is|was) |(?:(?:can|could|would) you )?(?:show|list|name|tell) (?:me )?)(?:the (?:(?:other|remaining)(?: ${groupCount})?(?: ${groupNoun})?|rest(?: of (?:them|those|these))?|others))$`,
);

export function queryScope(text: string) {
  if (freshSearch.test(text)) return 'new';
  if (followUp.test(text.replace(/^actually /, '')) || changeConstraint.test(text) || referencesResult.test(text) || referencesAnalysis.test(text) || asksForRemainingGroups.test(text)) return 'refine';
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
