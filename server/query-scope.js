import { marketByName } from '../shared/markets.js';

const followUp = /^(?:and|also|only|just|now only|what about|how about|same|keep|narrow|refine|limit|in|from|on|by|for|above|below|over|under|between|at least|at most|this (?:week|month|quarter|year)|last (?:week|month|quarter|year)|today|yesterday)\b/;
const referencesResult = /\b(?:of (?:those|these|them)|(?:those|these|the same) (?:deals|sales|transactions|results|filters)|the same (?:for|in|by|with)|within (?:that|this) (?:scope|set|selection))\b/;
const freshSearch = /\b(?:new (?:query|search)|start (?:over|fresh)|across all|in all (?:regions|countries)|all (?:regions|countries|currencies)|all time|regardless of)\b/;

export function queryScope(text) {
  if (freshSearch.test(text)) return 'new';
  if (followUp.test(text.replace(/^actually /, '')) || referencesResult.test(text)) return 'refine';
  if (/\binstead$/.test(text) && !/^(?:show|list|find|give me)\b/.test(text)) return 'refine';
  return null;
}

export function refineQuery(previous, parsed, replaceAmount) {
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
  const nextContinent = next.continent ?? marketByName.get(next.country)?.continent;
  const oldContinent = filters.continent ?? marketByName.get(filters.country)?.continent;
  if (nextContinent && oldContinent && nextContinent !== oldContinent) {
    for (const field of ['continent', 'country', 'region']) {
      delete filters[field];
      delete bindings[field];
    }
  } else if (next.country && filters.country && next.country !== filters.country) {
    delete filters.region;
    delete bindings.region;
  }
  for (const field of [...Object.keys(next), ...Object.keys(parsed.bindings)]) {
    delete filters[field];
    delete bindings[field];
  }

  const newReport = parsed.metrics?.length || parsed.preview || parsed.listTransactions;
  return {
    ...parsed, filters: { ...filters, ...next }, bindings: { ...bindings, ...parsed.bindings },
    metrics: newReport ? parsed.metrics : previous.metrics ?? (previous.metric ? [previous.metric] : undefined),
    preview: newReport ? parsed.preview : previous.preview,
    listTransactions: newReport ? parsed.listTransactions : previous.listTransactions,
    refined: true,
  };
}
