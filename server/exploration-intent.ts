import { referencesAnalysis } from './query-scope.ts';
import {
  makeExploration, type ExplorationDimension, type ExplorationField, type ExplorationMetric, type ExplorationPlan,
  type ExplorationQuery, type ExplorationReference, type ExplorationTerm,
} from './exploration.ts';

type Dates = Partial<Pick<ExplorationQuery, 'from' | 'until'>>;
type Amounts = Partial<Pick<ExplorationQuery, 'minCents' | 'maxCents' | 'amountBasis'>>;
export type EntityMatch = { field: ExplorationField; alias: string; choices: string[]; kind: 'exact' | 'learned' | 'partial'; start: number; end: number };
export type DisplayedGroups = { field: ExplorationField; values: string[] };
const cohortComparison = /^\s*(?:compare |what is |show (?:me )?)?(?:(?:the )?(?:revenue|deal count|average deal size|sales) (?:in |for )?)?matchedentity (?:vs|versus|compared (?:with|to)|and) matchedentity\s*$/;
const simpleOr = /^\s*(?:(?:show|list|find) (?:me )?)?matchedentity or matchedentity (?:sales|deals|transactions)\s*$/;
const basicStatistic = /^\s*(?:(?:what is|what|show(?: me)?|give me) (?:our |the )?)?(median|90th percentile|smallest|largest) (?:deal size|transaction amount)(?: (?:in|for|by) matchedentity)?\s*$/;
const simpleTimeSeries = /^\s*(?:show(?: me)? |give me )?(?:(monthly|weekly|daily) (revenue|deal count)|(revenue|deal count) by (month|week|day))(?: (?:in|for) matchedentity)?(?: ((?:this|last) (?:week|month|quarter|year)))?\s*$/;

const sampleNumbers = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const sampleSize = `(\\d+|${sampleNumbers.join('|')})`;
const closes = '(?:closed deals?|closes?|deals?|sales?|transactions?)';
const regionWith = 'regions? (?:with|that (?:had|have))';
const regionalRule = new RegExp([
  `\\b(?:skip|exclude|drop|ignore|omit|leave out|filter out) (?:any |the )?${regionWith} (?:fewer than|less than) ${sampleSize} ${closes}\\b`,
  `\\b${regionWith} (?:at least|a minimum of) ${sampleSize} ${closes}\\b`,
  `\\b(?:at least|minimum(?: of)?) ${sampleSize} ${closes} (?:per|in each) region\\b`,
].join('|'));

export function regionalMinimum(text: string) {
  const match = text.match(regionalRule);
  if (!match) return null;
  const amount = match[1] ?? match[2] ?? match[3];
  const minimum = /^\d+$/.test(amount) ? Number(amount) : sampleNumbers.indexOf(amount);
  return minimum > 0 && minimum <= 10_000 ? { minimum, wording: match[0] } : null;
}

export function regionalRanking(text: string, periods: Dates[] | null | undefined, sample: ReturnType<typeof regionalMinimum>) {
  if (!periods || !sample) return null;
  const request = text.replace(sample.wording, '');
  const direction = /\b(?:moved up|went up|improv\w*|grew|increas\w*|jump\w*|gained|growth|rank\w*.*change)\b/;
  const reps = /\b(?:who|reps?|representatives?)\b/.test(request);
  const regions = /\b(?:which regions?|by region|rank (?:the )?regions?)\b/.test(request);
  if (!direction.test(request) || reps === regions ||
      /\b(?:except|excluding|without|also|plus|only|top \d+|bottom|worst|absolute|dollar change|after|before|per day|weekday|by customer|by market|by country|by continent|by currency|combined)\b/.test(request)) return null;
  const metrics = ([
    /\b(?:average|mean|avg) (?:deal|ticket|sale|transaction)/.test(request) && 'average',
    /\bmedian (?:deal|ticket|sale|transaction)/.test(request) && 'median',
    /\b(?:revenue|total sales|bookings)\b/.test(request) && 'revenue',
    /\b(?:deal count|number of (?:closes|deals)|close volume)\b/.test(request) && 'count',
  ] as Array<false | ExplorationMetric>).filter((metric): metric is ExplorationMetric => typeof metric === 'string');
  if (metrics.length !== 1) return null;
  const [metric] = metrics;
  const plan = makeExploration(periods.map(period => ({
    ...period, groupBy: [reps ? 'rep' : 'region'], metrics,
    minDeals: sample.minimum, minDealsBy: 'region',
  })));
  plan.calculations = [{ operation: 'group_change', left: { query: 0, row: null, metric }, right: { query: 1, row: null, metric } }];
  return plan;
}

export function needsExploration(text: string, periodComparison: boolean) {
  return /\b(?:median|percentile|p90|share|pct|percent|concentration|distribution|time series|seasonality|correlat\w*|variance|mix|cohorts?|proportion|percentage of|how much of|what fraction|outliers?|top decile)\b/.test(text) ||
    (/\b(?:top|bottom) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:sales )?(?:reps|representatives|customers|clients|regions|countries)\b/.test(text) &&
      /\b(?:worth|priced|minimum value|cutoff|amount threshold|(?:gap|difference) (?:between|from)|contribut\w* to)\b/.test(text)) ||
    /\b(?:dropped out|stop(?:ped)? qualifying|outranked|fell off|new to the ranking|left the ranking)\b/.test(text) ||
    /\b(?:or|except|without|excluding|not|don t)\b/.test(text) ||
    /\bby (?:region|continent|country|rep|customer|currency)s? and (?:by )?(?:region|continent|country|rep|customer|currency)s?\b/.test(text) ||
    /\b(?:by|per|each) (?:hours?|days?|weekdays?|weeks?|months?|quarters?|years?)\b|\b(?:hourly|daily|weekly|monthly|quarterly|yearly) (?:revenue|sales|deals?|deal count)\b/.test(text) ||
    (!periodComparison && /\b(?:compare|versus|vs|compared (?:with|to)|relative to)\b/.test(text));
}

function matchedComparison(text: string, matches: EntityMatch[], dates: Dates, amounts: Amounts) {
  const subjects = matches.filter(match => match.field !== 'currency').sort((a, b) => a.start - b.start);
  const denominations = matches.filter(match => match.field === 'currency');
  if (subjects.length !== 2 || subjects[0].field !== subjects[1].field || denominations.length > 1 ||
      subjects[0].choices[0] === subjects[1].choices[0]) return null;
  const comparison = /\b(?:compare|vs|versus|compared (?:with|to)|beat|outperform\w*|side by side|difference)\b|\bwhich\b.*\b(?:more|higher|less|lower|larger|smaller)\b/;
  const additionalWork = /\b(?:median|percentile|p90|share|pct|proportion|percent|ratio|growth|changes?|excluding|exclude|except|without|each|distribution|why|difference over time)\b|\bby (?:region|continent|country|rep|customer|currency|hour|day|week|month)s?\b/;
  if ((!comparison.test(text) && !cohortComparison.test(text)) || additionalWork.test(text)) return null;
  if (Object.values(dates).some(value => value?.includes('T'))) return null;
  const wantsRevenue = /\b(?:revenue|booked|bookings|dollars)\b/.test(text);
  const wantsCount = /\b(?:count|volume|how many|number of)\b/.test(text);
  const wantsAverage = /\b(?:average|mean|avg)\b/.test(text);
  const metrics: ExplorationMetric[] = [
    ...(wantsRevenue ? ['revenue'] as const : []), ...(wantsCount ? ['count'] as const : []), ...(wantsAverage ? ['average'] as const : []),
  ];
  if (!metrics.length) metrics.push('revenue', 'count', 'average');
  const plan = makeExploration(subjects.map(({ field, choices: [value] }) => ({
    terms: [{ field, operator: 'in', values: [value] }], metrics, ...dates, ...amounts,
  })));
  if (denominations[0]?.alias !== 'dollars' && !/\b(?:equivalent|converted|common currency)\b/.test(text)) {
    plan.currency = denominations[0]?.choices[0] ?? null;
  }
  plan.calculations = metrics.map(metric => ({
    operation: 'difference', left: { query: 0, row: null, metric }, right: { query: 1, row: null, metric },
  }));
  return plan;
}

function repeatCustomerShare(text: string, terms: ExplorationTerm[], dates: Dates, amounts: Amounts) {
  if (!/\b(?:percent|percentage|pct|share|proportion|fraction) of\b(?! (?:our |the )?repeat\b)/.test(text) ||
      !/\b(?:customers|accounts|clients)\b/.test(text) ||
      !/\b(?:repeat(?:ed)? (?:customers|accounts|clients|buyers|purchases)|(?:bought|purchased|closed) (?:again|more than once|at least (?:twice|two times)))\b/.test(text) ||
      /\b(?:and also|except|exclude|excluding|without|top|bottom|at least three|more than twice)\b/.test(text)) return null;
  const grouping = text.match(/\b(?:by|per|in each|for each) (?:matchedentity )?(?:sales )?(regions?|countries|continents?|reps?|markets?)\b/)?.[1];
  const normalized = grouping === 'countries' || grouping === 'market' || grouping === 'markets' ? 'country' : grouping?.replace(/s$/, '');
  const group = (['country', 'region', 'continent', 'rep'] as const).find(field => field === normalized);
  if (!group) return null;
  const plan = makeExploration([{ terms, groupBy: [group], metrics: ['customers', 'repeatCustomers'], ...dates, ...amounts }]);
  const ref = (metric: ExplorationMetric): ExplorationReference => ({ query: 0, row: null, metric });
  plan.calculations = [{ operation: 'group_share', left: ref('repeatCustomers'), right: ref('customers') }];
  return plan;
}

export function knownExploration(text: string, matches: EntityMatch[], dates: Dates, amounts: Amounts) {
  if (matches.some(match => match.choices.length !== 1)) return null;
  const entities: ExplorationTerm[] = [...matches].sort((a, b) => a.start - b.start).map(({ field, choices: [value] }) => ({ field, operator: 'in', values: [value] }));
  if (matches.length === 2 && matches[0].field === matches[1].field) {
    if (simpleOr.test(text)) return makeExploration([{
      terms: [{ ...entities[0], values: [entities[0].values[0], entities[1].values[0]] }],
      metrics: ['count'], showDeals: true,
    }]);
  }
  const repeated = repeatCustomerShare(text, entities, dates, amounts);
  if (repeated) return repeated;
  const comparison = matchedComparison(text, matches, dates, amounts);
  if (comparison) return comparison;

  if (matches.length > 1) return null;
  const statistic = text.match(basicStatistic)?.[1];
  if (statistic) {
    const statistics: Record<string, ExplorationMetric> = { median: 'median', '90th percentile': 'p90', smallest: 'minimum', largest: 'maximum' };
    const metric = statistics[statistic];
    const plan = makeExploration([{ terms: entities, metrics: [metric] }]);
    plan.currency = matches[0]?.field === 'currency' ? entities[0].values[0] : null;
    return plan;
  }
  const time = text.match(simpleTimeSeries);
  if (time && (!time[5] || (dates.from && dates.until))) {
    const series: Record<string, ExplorationDimension> = { monthly: 'month', weekly: 'week', daily: 'day', month: 'month', week: 'week', day: 'day' };
    const group = series[time[1] ?? time[4]];
    const plan = makeExploration([{
      terms: entities, groupBy: [group], metrics: [(time[2] ?? time[3]) === 'revenue' ? 'revenue' : 'count'],
      ...dates, ...amounts,
    }]);
    plan.currency = matches[0]?.field === 'currency' ? entities[0].values[0] : null;
    return plan;
  }
  return null;
}

export function narrowExploration(plan: ExplorationPlan, text: string, matches: EntityMatch[], dates: Dates): ExplorationPlan | null {
  if (/^\s*(?:only|just|what about|how about|in|for) (?:in )?matchedentity\s*$/.test(text) &&
      matches.length === 1 && matches[0].choices.length === 1) {
    const [{ field, choices: [value] }] = matches;
    if (field === 'currency') return { ...plan, currency: value };
    const existing = plan.queries.map(query => query.terms.filter(term => term.field === field));
    if (existing.every(terms => JSON.stringify(terms) === JSON.stringify(existing[0])) &&
        existing[0].length <= 1 && existing[0].every(term => term.operator === 'in' && term.values.length === 1)) {
      return { ...plan, queries: plan.queries.map(query => ({
        ...query, terms: [...query.terms.filter(term => term.field !== field), { field, operator: 'in', values: [value] }],
      })) };
    }
  }
  const dateOnly = /^\s*(?:only |just |what about )?(?:(?:this|last) (?:week|month|quarter|year)|today|yesterday)\s*$/.test(text);
  const sameAnalysis = referencesAnalysis.test(text) && !matches.length &&
    !/\b(?:and|also|plus|except|without|exclude|count|revenue|average|median|largest|smallest|top|bottom|by)\b/.test(text);
  if ((dateOnly || sameAnalysis) && dates.from && dates.until && plan.queries.every(query => query.from === plan.queries[0].from && query.until === plan.queries[0].until)) {
    return { ...plan, queries: plan.queries.map(query => ({ ...query, ...dates })) };
  }
  return null;
}

export function remainingExploration(plan: ExplorationPlan | null | undefined, displayedGroups?: DisplayedGroups | null): ExplorationPlan | null {
  if (plan?.queries.length !== 1 || plan.calculations.length || !displayedGroups?.values.length) return null;
  const [query] = plan.queries;
  const { field, values } = displayedGroups;
  if (query.groupBy.length !== 1 || query.groupBy[0] !== field || query.showDeals) return null;
  const previousExclusion = query.terms.find(term => term.field === field && term.operator === 'exclude');
  const terms = query.terms.filter(term => term !== previousExclusion);
  terms.push({ field, operator: 'exclude', values: [...new Set([...(previousExclusion?.values ?? []), ...values])] });
  return { ...plan, queries: [{ ...query, terms, limit: null }] };
}
