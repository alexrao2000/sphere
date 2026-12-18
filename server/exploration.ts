import { matchesTransaction, transactionViewUrl, type TransactionFilters } from '../shared/filters.ts';
import { countryFor, continentFor } from '../shared/markets.ts';
import { maxSalesFilterCents, rates, usdCents, type Currency, type Transaction } from '../shared/money.ts';
import { isIsoDay, isoDay, utcWeekStart } from '../shared/dates.ts';
import { salesDisplayedGroups, salesEvidence, salesExecutionIssues, salesExploration, salesOpening } from './sales-explanation.ts';
import { relatedSalesObservation } from './sales-observation.ts';
import { asksForRemainingGroups } from './query-scope.ts';
import { chatVisualKinds, type ChatVisual, type ChatVisualKind, type ChatVisualPoint } from '../shared/chat-visual.ts';

import type { openStore } from './store.ts';
import type { TraceRecorder } from './telemetry/index.ts';

export type ExplorationField = (typeof fields)[number];
export type ExplorationDimension = (typeof dimensions)[number];
export type ExplorationMetric = keyof typeof measures;
export type ExplorationTerm = {
  field: (typeof termFields)[number]; operator: 'in' | 'exclude' | 'before' | 'atOrAfter'; values: string[];
};
export type ExplorationQuery = {
  terms: ExplorationTerm[];
  from: string | null; until: string | null; minCents: number | null; maxCents: number | null;
  unit?: 'native' | 'usd' | null; amountBasis?: 'usd' | null; dropLargest?: number | null;
  customerHistory?: { before: string; status: 'returning' | 'first-time' } | null;
  groupBy: ExplorationDimension[]; metrics: ExplorationMetric[]; minDeals: number | null; minDealsBy?: 'region' | null;
  sortBy: ExplorationMetric | null; ascending: boolean; limit: number | null; showDeals: boolean;
};
export type ExplorationReference = { query: number; row: number | string | null; metric: ExplorationMetric };
export type ExplorationCalculation = { operation: (typeof operations)[number]; left: ExplorationReference; right: ExplorationReference };
type ExplorationVisual = { kind: ChatVisualKind; query: number | null; metric: ExplorationMetric };
export type ExplorationPlan = { currency: string | null; summarize?: boolean | null; visual?: ExplorationVisual | false | null;
  queries: ExplorationQuery[]; calculations: ExplorationCalculation[] };
export type ExplorationCatalog = Record<ExplorationField, string[]>;
type Store = Pick<ReturnType<typeof openStore>, 'explorationRows'>;
type Cohort = { query: ExplorationQuery; scope: string; parts: string[]; unit: string | null };
type Read = Cohort & ({ limited: true; rows?: undefined } | {
  limited?: false; rows: Transaction[]; source: string | null; removed: Transaction[];
});
type Stats = { count: number } & Partial<Record<ExplorationMetric, number | null>>;
type Group = { key: string; label: string; values: Stats };
type Result = Cohort & { groups: Group[]; allGroups: Group[] } & ({
  limited: true; total?: undefined; source?: undefined; removed?: undefined; groupCount?: undefined;
  regionalSample?: undefined; excludedGroups?: undefined; deals?: undefined;
} | {
  limited?: false; total: Stats; source: string | null; removed: Transaction[]; groupCount: number;
  regionalSample: string[] | null; excludedGroups: number; deals: Transaction[];
});
type Available = Extract<Result, { limited?: false }>;
type Format = (metric: ExplorationMetric, value: number | null | undefined, unit?: string | null) => string;

const fields = ['region', 'continent', 'country', 'rep', 'customer', 'currency'] as const;
const periods = ['hour', 'weekday', 'day', 'week', 'month', 'quarter', 'year'] as const;
const dimensions = [...fields, ...periods, 'deal'] as const;
const termFields = [...fields, 'hour'] as const;
const hourValues = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);

const measures = {
  revenue: 'Revenue', count: 'Deal count', average: 'Average deal size', median: 'Median deal size',
  p90: '90th percentile deal size', minimum: 'Smallest deal', maximum: 'Largest deal',
  customers: 'Unique customers', repeatCustomers: 'Repeat customers', reps: 'Active reps',
};
const monetary = new Set<ExplorationMetric>(['revenue', 'average', 'median', 'p90', 'minimum', 'maximum']);
const metrics = Object.keys(measures) as ExplorationMetric[];
const timeDimensions = ['day', 'week', 'month', 'quarter', 'year'] as const;
export function requestsSalesVisual(text: string) {
  return /\b(?:visuali[sz]e|plot|graph|chart|diagram|visuali[sz]ation)\b/i.test(text) &&
    !/\b(?:chart notes?|what (?:is|does) (?:this|that|the) chart)\b/i.test(text);
}
const operations = ['share', 'change', 'difference', 'ratio', 'sum', 'group_change', 'group_delta', 'group_share', 'group_membership', 'revenue_drivers'] as const;
const calculationActivity: Record<Exclude<(typeof operations)[number], 'group_change' | 'group_delta'>, string> = {
  share: 'Calculated the share of the total',
  change: 'Compared the change between results',
  difference: 'Checked the difference between results',
  ratio: 'Compared one result as a multiple of another',
  sum: 'Added the selected results',
  group_share: 'Compared each group’s share of the total',
  group_membership: 'Checked which groups entered or dropped out',
  revenue_drivers: 'Compared the effects of deal volume and average deal size',
};
const queryLimit = 4;
const calculationLimit = 4;
const groupLimit = 10;
const rowLimit = 10_000;
const epoch = '0000-01-01T00:00:00.000Z';

const object = <T extends Record<string, unknown>>(properties: T) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const nullable = (type: string) => ({ type: [type, 'null'] });
const oneOf = (values: readonly string[], allowNull = false) => ({
  type: allowNull ? ['string', 'null'] : 'string', enum: allowNull ? [...values, null] : values,
});
const many = <T>(items: T) => ({ type: 'array', items });

const querySchema = object({
  terms: many(object({ field: oneOf(termFields), operator: oneOf(['in', 'exclude', 'before', 'atOrAfter']), values: many({ type: 'string' }) })),
  from: nullable('string'), until: nullable('string'), minCents: nullable('integer'), maxCents: nullable('integer'),
  unit: oneOf(['native', 'usd'], true), amountBasis: oneOf(['usd'], true), dropLargest: nullable('integer'),
  customerHistory: { ...object({ before: { type: 'string' }, status: oneOf(['returning', 'first-time']) }), type: ['object', 'null'] },
  groupBy: many(oneOf(dimensions)), metrics: many(oneOf(metrics)), minDeals: nullable('integer'), minDealsBy: oneOf(['region'], true),
  sortBy: oneOf(metrics, true), ascending: { type: 'boolean' }, limit: nullable('integer'), showDeals: { type: 'boolean' },
});
const visualSchema = object({ kind: oneOf(chatVisualKinds), query: nullable('integer'), metric: oneOf(metrics) });
const referenceSchema = object({ query: { type: 'integer' }, row: { type: ['integer', 'string', 'null'] }, metric: oneOf(metrics) });
export const explorationSchema = {
  ...object({
    currency: oneOf(['USD', 'EUR', 'GBP', 'CAD'], true), summarize: nullable('boolean'),
    visual: { anyOf: [visualSchema, { type: 'boolean', enum: [false] }, { type: 'null' }] },
    queries: many(querySchema),
    calculations: many(object({ operation: oneOf(operations), left: referenceSchema, right: referenceSchema })),
  }),
  type: ['object', 'null'],
};

export const explorationInstructions = [
  'Plan bounded read-only analyses of closed sales. Cover all requested measures and comparisons. The records do not establish profit, conversion, lost deals, renewals, forecasts, targets, motives, or causation.',
  'Use up to four queries and four calculations. Each query has ANDed terms, UTC dates (from inclusive, until exclusive), up to two grouping dimensions, four metrics, and ten displayed groups. Fill unused optional fields with null. Use exact catalog values. Only hour supports before and atOrAfter with one HH:00 value such as 12:00. Only use hour when clock time is requested. Omit unused terms entirely and never emit an empty values array. A sort metric must also appear in metrics.',
  'Plan currency filters the recorded currency across all queries. Leave it null for comparisons across currencies and USD-equivalent reporting. For native amounts in each query, give it a single currency in term and unit native. For USD equivalents use unit usd or the default. Set amountBasis usd for converted deal-size thresholds. A converted USD threshold never adds a currency filter.',
  'A null row references the full cohort, even in a grouped query. A string row selects an exact named group from a query grouped by one field. An integer selects a displayed row using a zero-based index. Put every requested cohort metric in metrics, including count, median and repeatCustomers when requested. For top-N revenue share group by customer, sort by revenue descending, limit N, and compare row "shown" to null in the same query.',
  'To count customers who bought more than once within the requested scope, use repeatCustomers without grouping. Use customerHistory instead when the user defines returning by a purchase before the current period.',
  'For a period comparison before and after removing the largest deals, use untrimmed and trimmed queries for each period. The trimmed query already lists the removed deals by client and amount. Include separate calculations for the untrimmed comparison and the trimmed comparison. This fits within four queries when comparing two periods.',
  'Use dropLargest to remove exactly that many individual transactions by amount before calculating the query. Use customerHistory with a before date and a status of returning or first-time for customers with or without any earlier deal across the entire workspace. Retain the transaction filters and dates of the referenced result on a subset query. The past-purchase cutoff goes only in customerHistory.before. Use group_share to compare regional subset totals with full regional totals.',
  'share divides left by right as a percent, difference subtracts right from left, ratio divides, and sum adds. change computes percentage change. For changes over time put the later query on the left. group_change ranks by percent change; group_delta ranks by signed change in the metric’s units and reports both values. For a directional ranking of improvement, growth, or movement over time, use percent change by default; use amount change when the user specifies dollars, units, or absolute change. Include both ranking calculations if requested. Both grouped operations require null rows. Set minDeals on both compared queries when the minimum applies in both periods. With minDealsBy null, minDeals applies to each group, including each rep when grouping by rep. Set minDealsBy region only when eligibility applies per region before grouping. revenue_drivers separates deal count and average deal size effects.',
  'Use group_membership to explain who entered or left a ranked list and why. Include both ranked queries, with the current ranking on the left, original on the right, matching dimensions and ranked measure, null row references, and each list’s original limit, scope, sort and cutoff. This operation distinguishes groups with no qualifying deals from those that were outranked.',
  'Set summarize true for a conclusion or comparison across multiple results. All calculated facts are retained in the answer. Use false or null for a simple lookup or single calculation.',
  'Offer a visual when requested or when it clarifies a trend, comparison, or hierarchy. Select visual.kind, visual.metric from the chosen query metrics, and visual.query using the zero-based query index. Use line for one chronological grouping (day, week, month, quarter, or year), bar for categorical comparisons, and tree for nested groups with exactly two grouping fields. Use bar with query null to compare multiple cohort totals of the same measure and currency basis. Use false for visual when the user or an applicable lesson calls for tables or text without graphics. Use null to allow automatic selection when appropriate. Never supply chart values yourself.',
  'Follow-ups change only the requested parts of the previous plan. A conditional fallback may inherit scope. Return typed query data only.',
  'To identify individual deals by largest or smallest amount, use groupBy [deal], sortBy revenue, and the requested limit and direction. The group row includes the customer and date. Use one combined scope when asked for the single largest across periods, or separate scopes when asked for the largest in each period. showDeals only lists the most recent deals and cannot identify an amount ranking.',
];

function hasShape(value: unknown, shape: { required: readonly string[] }) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === shape.required.length &&
    shape.required.every(key => Object.hasOwn(value, key));
}

function listOf(values: unknown, minimum: number, maximum: number, allowed: readonly string[]) {
  return Array.isArray(values) && values.length >= minimum && values.length <= maximum &&
    new Set(values).size === values.length && values.every(value => allowed.includes(value));
}

function validBound(value: unknown, max: number) {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max);
}

const validDate = (value: unknown) => value === null || isIsoDay(value);

const queryOptions = { minDealsBy: null, unit: null, amountBasis: null, dropLargest: null, customerHistory: null };

function effectiveCurrency(query: ExplorationQuery, currency: string | null) {
  if (query.unit === 'usd') return null;
  const native = query.unit === 'native' && query.terms.find(term =>
    term.field === 'currency' && term.operator === 'in' && term.values.length === 1)?.values[0];
  return currency ?? (native || null);
}

function validQuery(query: ExplorationQuery, catalog: ExplorationCatalog, currency: string | null) {
  if (!hasShape({ ...queryOptions, ...query }, querySchema) || !Array.isArray(query.terms) || query.terms.length > 8) return false;
  const termSchema = querySchema.properties.terms.items;
  if (!query.terms.every(term => {
    if (!hasShape(term, termSchema) || !termFields.includes(term.field)) return false;
    if (['in', 'exclude'].includes(term.operator)) {
      return listOf(term.values, 1, 8, term.field === 'hour' ? hourValues : catalog[term.field]);
    }
    return term.field === 'hour' && ['before', 'atOrAfter'].includes(term.operator) && listOf(term.values, 1, 1, hourValues);
  })) return false;
  const history = query.customerHistory;
  if ((query.unit != null && !['usd', 'native'].includes(query.unit)) ||
      (query.unit === 'native' && !effectiveCurrency(query, currency)) ||
      (query.amountBasis != null && query.amountBasis !== 'usd') ||
      !validBound(query.dropLargest ?? null, groupLimit) ||
      (history != null && (!hasShape(history, querySchema.properties.customerHistory) ||
        !isIsoDay(history.before) || !['returning', 'first-time'].includes(history.status)))) return false;
  const termKeys = query.terms.map(term => `${term.field}:${term.operator}`);
  return new Set(termKeys).size === termKeys.length &&
    validDate(query.from) && validDate(query.until) && (!query.from || !query.until || query.from < query.until) &&
    validBound(query.minCents, maxSalesFilterCents) && validBound(query.maxCents, maxSalesFilterCents) &&
    (query.minCents ?? 0) <= (query.maxCents ?? maxSalesFilterCents) &&
    listOf(query.groupBy, 0, 2, dimensions) && listOf(query.metrics, 1, 4, metrics) &&
    validBound(query.minDeals, rowLimit) && (query.minDealsBy == null || (query.minDealsBy === 'region' && (query.minDeals ?? 0) > 0)) &&
    (query.sortBy === null || query.metrics.includes(query.sortBy)) && typeof query.ascending === 'boolean' && typeof query.showDeals === 'boolean' &&
    (query.limit === null || (validBound(query.limit, groupLimit) && query.limit > 0));
}

function validVisualPlan(visual: ExplorationVisual, queries: ExplorationQuery[], currency: string | null) {
  if (!hasShape(visual, visualSchema) || !chatVisualKinds.includes(visual.kind) || !metrics.includes(visual.metric)) return false;
  if (visual.query === null) return visual.kind === 'bar' && queries.length > 1 && queries.every(query =>
    query.metrics.includes(visual.metric) && (!monetary.has(visual.metric) || effectiveCurrency(query, currency) === effectiveCurrency(queries[0], currency)));
  const query = Number.isInteger(visual.query) ? queries[visual.query] : undefined;
  if (!query || !query.metrics.includes(visual.metric) || !query.groupBy.length || query.groupBy.includes('deal')) return false;
  if (visual.kind === 'tree') return query.groupBy.length === 2;
  if (visual.kind === 'line') return query.groupBy.length === 1 && timeDimensions.some(field => field === query.groupBy[0]);
  return true;
}

export function validateExploration(input: unknown, catalog: ExplorationCatalog,
  entities: readonly { field: string; value: string }[] = [],
): input is ExplorationPlan {
  if (!input || typeof input !== 'object') return false;
  const plan = input as ExplorationPlan;
  if (!plan || !hasShape({ summarize: null, visual: null, ...plan }, explorationSchema) || (plan.summarize != null && typeof plan.summarize !== 'boolean') || (plan.currency !== null && !catalog.currency.includes(plan.currency)) ||
      !Array.isArray(plan.queries) || !plan.queries.length || plan.queries.length > queryLimit ||
      !plan.queries.every(query => validQuery(query, catalog, plan.currency)) ||
      !Array.isArray(plan.calculations) || plan.calculations.length > calculationLimit) return false;
  if (plan.visual != null && plan.visual !== false && !validVisualPlan(plan.visual, plan.queries, plan.currency)) return false;
  if (!entities.every(({ field, value }) => plan.queries.some(query => query.terms.some(term =>
    term.field === field && term.values.includes(value))) || (field === 'currency' && value === plan.currency))) return false;

  const validReference = (reference: ExplorationReference) => {
    if (!hasShape(reference, referenceSchema) || !Number.isInteger(reference.query)) return false;
    const query = plan.queries[reference.query];
    if (!query || !query.metrics.includes(reference.metric)) return false;
    const { row } = reference;
    if (row === null) return true;
    if (!query.groupBy.length) return false;
    if (row === 'shown') return ['revenue', 'count'].includes(reference.metric);
    if (typeof row !== 'string') return validBound(row, (query.limit ?? groupLimit) - 1);
    const [dimension] = query.groupBy;
    return query.groupBy.length === 1 && dimension !== 'deal' && row.length > 0 && row.length <= 100 &&
      (!isField(dimension) || catalog[dimension].includes(row) ||
        (['country', 'continent'].includes(dimension) && row === 'Unassigned'));
  };
  return plan.calculations.every(calc => {
    if (!hasShape(calc, explorationSchema.properties.calculations.items) || !operations.includes(calc.operation) ||
        !validReference(calc.left) || !validReference(calc.right)) return false;
    const { left, right, operation } = calc;
    if (monetary.has(left.metric) && monetary.has(right.metric) &&
        (effectiveCurrency(plan.queries[left.query], plan.currency) ?? 'USD') !==
        (effectiveCurrency(plan.queries[right.query], plan.currency) ?? 'USD')) return false;
    if (['group_change', 'group_delta', 'group_share', 'group_membership'].includes(operation)) {
      const groups = plan.queries[left.query].groupBy;
      const sameUnits = monetary.has(left.metric) === monetary.has(right.metric);
      return left.row === null && right.row === null && (operation === 'group_share' ? sameUnits : left.metric === right.metric) &&
        groups.length > 0 && !groups.includes('deal') && groups.join() === plan.queries[right.query].groupBy.join() &&
        (operation !== 'group_membership' || [left, right].every(ref => plan.queries[ref.query].sortBy === ref.metric));
    }
    if (operation === 'revenue_drivers') return left.metric === 'revenue' && right.metric === 'revenue' && left.row === null && right.row === null;
    return operation === 'ratio' || monetary.has(left.metric) === monetary.has(right.metric);
  });
}

const numeric = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 });
const calendarDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'medium' });
const calendarMonth = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const escape = (input: string) => input.replace(/[\\`*_<>[\]|]/g, '\\$&').replace(/[\r\n]+/g, ' ');
const displayDimensions: Partial<Record<ExplorationDimension, string>> = {
  rep: 'sales rep', hour: 'UTC hour', weekday: 'UTC weekday', deal: 'individual deal',
};
const dimensionName = (field: ExplorationDimension) => displayDimensions[field] ?? field;
const isField = (value: unknown): value is ExplorationField => fields.some(field => field === value);

const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const heading = (value: string) => value.split(' ').map((word, index) =>
  index && ['a', 'as', 'by', 'in', 'of', 'per', 'the'].includes(word) ? word : label(word)).join(' ');
const tableRow = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
function table(headers: string[], rows: string[][], numericFrom = headers.length, textColumn: number | null = null) {
  return rows.length ? [tableRow(headers), tableRow(headers.map((_, i) => i >= numericFrom && i !== textColumn ? '---:' : '---')),
    ...rows.map(tableRow)].join('\n') : '';
}

function dimension(row: Transaction, field: ExplorationDimension): string {
  if (field === 'deal') return row.id;
  if (field === 'country') return countryFor(row) || 'Unassigned';
  if (field === 'continent') return continentFor(row) || 'Unassigned';
  if (isField(field)) return row[field];
  if (field === 'day') return row.date.slice(0, 10);
  if (field === 'month') return row.date.slice(0, 7);
  if (field === 'year') return row.date.slice(0, 4);
  if (field === 'hour') return `${row.date.slice(11, 13)}:00`;
  const date = new Date(row.date);
  if (field === 'weekday') return weekdays[date.getUTCDay()];
  if (field === 'quarter') return `${date.getUTCFullYear()} Q${Math.floor(date.getUTCMonth() / 3) + 1}`;
  return isoDay(utcWeekStart(date));
}

function measureRows(rows: readonly Transaction[], selected: ExplorationMetric[], native: string | null) {
  const stats: Stats = { count: rows.length };
  if (selected.some(metric => monetary.has(metric))) {
    const amounts = rows.map(row => native ? row.amountCents : usdCents(row)).sort((a, b) => a - b);
    const quantile = (percentile: number) => {
      if (!amounts.length) return null;
      const index = (amounts.length - 1) * percentile;
      const lower = Math.floor(index);
      return amounts[lower] + (amounts[Math.ceil(index)] - amounts[lower]) * (index - lower);
    };
    stats.revenue = amounts.reduce((sum, amount) => sum + amount, 0);
    stats.average = amounts.length ? stats.revenue / amounts.length : null;
    stats.median = quantile(0.5);
    stats.p90 = quantile(0.9);
    stats.minimum = amounts[0] ?? null;
    stats.maximum = amounts.at(-1) ?? null;
  }
  if (selected.includes('customers') || selected.includes('repeatCustomers')) {
    const customers = new Map<string, number>();
    for (const row of rows) {
      const name = row.customer.toLowerCase();
      customers.set(name, (customers.get(name) ?? 0) + 1);
    }
    stats.customers = customers.size;
    stats.repeatCustomers = [...customers.values()].filter(count => count > 1).length;
  }
  if (selected.includes('reps')) stats.reps = new Set(rows.map(row => row.rep)).size;
  return stats;
}

function calendarPeriod({ from, until }: Pick<ExplorationQuery, 'from' | 'until'>) {
  if (!from || !until) return '';
  const start = new Date(from);
  const end = new Date(until);
  const last = new Date(end.getTime() - 1);
  return start.getUTCDate() === 1 && end.getUTCDate() === 1 &&
    start.getUTCMonth() === last.getUTCMonth() && start.getUTCFullYear() === last.getUTCFullYear()
    ? calendarMonth.format(start) : calendarDay.formatRange(start, last);
}

function scopeParts(query: ExplorationQuery, currency: string | null, formatValue = escape) {
  const terms = query.terms.map(({ field, operator, values }) =>
    `${dimensionName(field)} ${{ in: '', exclude: 'excluding ', before: 'before ', atOrAfter: 'from ' }[operator]}${values.map(formatValue).join(' or ')}`);
  const currencyLabel = query.terms.some(term => term.field === 'currency') ? undefined : currency;
  const date = calendarPeriod(query) || (query.from ? `from ${calendarDay.format(new Date(query.from))}`
    : query.until ? `before ${calendarDay.format(new Date(query.until))}` : '');
  return [...terms, currencyLabel, date,
    query.minCents !== null && `at least ${numeric.format(query.minCents / 100)}${query.amountBasis === 'usd' ? ' USD equivalent' : ''} per deal`,
    query.maxCents !== null && `at most ${numeric.format(query.maxCents / 100)}${query.amountBasis === 'usd' ? ' USD equivalent' : ''} per deal`,
    query.dropLargest && `exclude the largest ${query.dropLargest} ${query.dropLargest === 1 ? 'deal' : 'deals'}`,
    query.customerHistory && `${query.customerHistory.status} customers as of ${calendarDay.format(new Date(query.customerHistory.before))}`].filter((part): part is string => typeof part === 'string' && Boolean(part));
}

const scopeText = (query: ExplorationQuery, currency: string | null, formatValue: (value: string) => string) => scopeParts(query, currency, formatValue).join(', ') || 'All recorded sales';

async function readQuery(store: Store, query: ExplorationQuery, currency: string | null, cutoff: string, customerSets: Map<string, Set<string> | null>): Promise<Read> {
  const unit = effectiveCurrency(query, currency);
  const until = query.until ? `${query.until}T00:00:00.000Z` : cutoff;
  const from = query.from ? `${query.from}T00:00:00.000Z` : epoch;
  const boundedUntil = until < cutoff ? until : cutoff;
  const candidates = await store.explorationRows(from, boundedUntil, rowLimit + 1);
  const parts = scopeParts(query, currency);
  const scope = parts.join(', ') || 'All recorded sales';
  const history = query.customerHistory;
  const known = history && customerSets.get(history.before);
  if (candidates.length > rowLimit || (history && !known)) return { query, scope, parts, unit, limited: true };

  const filters: TransactionFilters = {
    ...(currency && { currency }),
    ...(query.amountBasis !== 'usd' && query.minCents !== null && { minCents: query.minCents }),
    ...(query.amountBasis !== 'usd' && query.maxCents !== null && { maxCents: query.maxCents }),
  };
  const rows = candidates.filter(row => matchesTransaction(row, filters) &&
    (!history || known?.has(row.customer.trim().toLowerCase()) === (history.status === 'returning')) &&
    (query.amountBasis !== 'usd' || ((query.minCents == null || usdCents(row) >= query.minCents) &&
      (query.maxCents == null || usdCents(row) <= query.maxCents))) && query.terms.every(term => {
    const actual = dimension(row, term.field);
    if (term.operator === 'before') return actual < term.values[0];
    if (term.operator === 'atOrAfter') return actual >= term.values[0];
    return term.values.includes(actual) !== (term.operator === 'exclude');
  }));
  const value = unit ? (row: Transaction) => row.amountCents : usdCents;
  const removed = query.dropLargest ? [...rows].sort((a, b) => value(b) - value(a) || a.id.localeCompare(b.id)).slice(0, query.dropLargest) : [];
  const removedIds = new Set(removed.map(row => row.id));
  const source = !history && !query.dropLargest && query.amountBasis !== 'usd' && query.terms.every(term => isField(term.field) && term.operator === 'in' && term.values.length === 1) &&
    new Set(query.terms.map(term => term.field)).size === query.terms.length
    ? transactionViewUrl({ ...filters, ...Object.fromEntries(query.terms.map(term => [term.field, term.values[0]])),
      ...(query.from && { from }), until: boundedUntil }) : null;
  return { query, scope, parts, unit, rows: removed.length ? rows.filter(row => !removedIds.has(row.id)) : rows, source, removed };
}

function regionalSamples(reads: Read[], calculations: ExplorationCalculation[]) {
  const samples = reads.map(result => {
    const { query, rows } = result;
    if (!query.minDealsBy || !rows) return null;
    const regions = Map.groupBy(rows, row => row.region);
    return new Set([...regions].filter(([, deals]) => deals.length >= (query.minDeals ?? 0)).map(([region]) => region));
  });
  const pairs = calculations.filter(calc => ['group_change', 'group_delta'].includes(calc.operation) && samples[calc.left.query] && samples[calc.right.query]);
  for (let pass = 1; pass < reads.length; pass += 1) {
    for (const { left, right } of pairs) {
      const rightRegions = samples[right.query];
      const leftRegions = samples[left.query];
      if (!rightRegions || !leftRegions) continue;
      const common = new Set([...leftRegions].filter(region => rightRegions.has(region)));
      samples[left.query] = common;
      samples[right.query] = common;
    }
  }
  return samples;
}

function summarizeQuery(read: Read, sample: Set<string> | null): Result {
  if (read.limited) return { ...read, groups: [], allGroups: [] };
  const { query, scope, unit } = read;
  const rows = sample ? read.rows.filter(row => sample.has(row.region)) : read.rows;
  const total = measureRows(rows, query.metrics, unit);
  const groups = query.groupBy.length
    ? [...Map.groupBy(rows, row => JSON.stringify(query.groupBy.map(field => dimension(row, field))))].map(([key, group]) => ({
      key,
      label: query.groupBy.map(field => field === 'deal'
        ? `${escape(group[0].customer)} · ${group[0].date.slice(0, 10)} · ${escape(group[0].rep)}`
        : escape(dimension(group[0], field))).join(' · '),
      values: measureRows(group, query.metrics, unit),
    })) : [];
  groups.sort((a, b) => {
    if (query.sortBy) {
      const left = a.values[query.sortBy];
      const right = b.values[query.sortBy];
      if (left !== right) return left == null ? 1 : right == null ? -1 : (query.ascending ? 1 : -1) * (left - right);
    }
    return a.label.localeCompare(b.label, 'en');
  });
  const rowMinimum = query.minDealsBy ? 0 : query.minDeals;
  const eligible = rowMinimum ? groups.filter(group => group.values.count >= rowMinimum) : groups;
  return {
    query, scope, parts: read.parts, unit, removed: read.removed, total, groups: eligible.slice(0, query.limit ?? groupLimit), groupCount: eligible.length, allGroups: groups,
    source: sample && rows.length !== read.rows.length ? null : read.source,
    excludedGroups: groups.length - eligible.length,
    regionalSample: sample ? [...sample].sort() : null,
    deals: query.showDeals && !query.groupBy.includes('deal') ? rows.slice(0, query.limit ?? groupLimit) : [],
  };
}

function compareGroups({ operation, left, right }: ExplorationCalculation, results: Result[], format: Format) {
  const comparePeriods = operation !== 'group_share';
  const rankByAmount = operation === 'group_delta';
  const current = results[left.query], baseline = results[right.query];
  if (current.limited || baseline.limited) return 'The recorded results do not support this group comparison.';
  const priorByGroup = new Map(baseline.allGroups.map(group => [group.key, group]));
  const currentByGroup = new Map(current.allGroups.map(group => [group.key, group]));
  const groups = new Map([...priorByGroup, ...currentByGroup]);
  const render = (metric: ExplorationMetric, value: number) => format(metric, value, current.unit);
  const comparisons = [];
  const regional = current.query.minDealsBy || baseline.query.minDealsBy;
  const priorMinimum = baseline.query.minDealsBy ? 0 : baseline.query.minDeals ?? 0;
  const recentMinimum = current.query.minDealsBy ? 0 : current.query.minDeals ?? 0;
  let missingBaseline = 0, lowSample = 0;
  for (const [key, group] of groups) {
    const prior = priorByGroup.get(key)?.values;
    const recent = currentByGroup.get(key)?.values;
    if ((prior?.count ?? 0) < priorMinimum || (recent?.count ?? 0) < recentMinimum) {
      lowSample += 1;
      continue;
    }
    const before = prior?.[right.metric] ?? (rankByAmount && ['revenue', 'count'].includes(right.metric) ? 0 : null);
    const after = recent?.[left.metric] ?? (monetary.has(left.metric) && left.metric !== 'revenue' ? null : 0);
    if (before == null || (before === 0 && !rankByAmount) || after === null) missingBaseline += 1;
    else comparisons.push({
      label: group.label, share: rankByAmount ? after - before : (after - (comparePeriods ? before : 0)) / before, before, after,
      priorCount: prior?.count ?? 0, recentCount: recent?.count ?? 0,
    });
  }
  comparisons.sort((a, b) => b.share - a.share || a.label.localeCompare(b.label, 'en'));
  const visible = comparisons.length <= groupLimit ? comparisons : [...comparisons.slice(0, 5), ...comparisons.slice(-5)];
  const dimension = current.query.groupBy.map(dimensionName).join(' and ');
  const name = comparePeriods ? `${measures[left.metric]} ${rankByAmount ? 'amount change' : 'change'}` : `${measures[left.metric]} as a share of ${measures[right.metric].toLowerCase()}`;
  const scope = current.scope === baseline.scope
    ? `The comparison uses ${current.scope}.` : `The comparison uses ${baseline.scope} as the earlier scope and ${current.scope} as the later scope.`;
  const leadingShare = comparisons[0]?.share;
  const leaders = comparePeriods ? [] : comparisons.filter(item => item.share === leadingShare).map(item => item.label);
  return [
    `### ${heading(`${name} by ${dimension}`)}`,
    scope,
    leaders.length && `${leaders.join(', ')} ${leaders.length > 1 ? 'tied for the highest share' : 'had the highest share'} at ${percent.format(leadingShare ?? 0)}.`,
    table(comparePeriods ? [heading(dimension), 'Earlier', 'Later', 'Change', 'Deals (Earlier → Later)']
      : [heading(dimension), 'Subset', 'Total', 'Share'], visible.map(item => [
      item.label,
      ...(comparePeriods ? [render(right.metric, item.before), render(left.metric, item.after),
        rankByAmount ? `${item.share > 0 ? '+' : ''}${render(left.metric, item.share)}` : percent.format(item.share),
        `${item.priorCount} → ${item.recentCount}`] : [render(left.metric, item.after), render(right.metric, item.before), percent.format(item.share)]),
    ]), 1),
    comparisons.length > visible.length && `The table shows ${visible.length} of ${comparisons.length} comparable groups.`,
    regional && `The comparison requires ${baseline.query.minDealsBy ? `${baseline.query.minDeals} closed deals per region in the baseline` : 'no regional minimum in the baseline'} and ${current.query.minDealsBy ? `${current.query.minDeals} in the selected period` : 'none in the selected period'}.`,
    (priorMinimum || recentMinimum) &&
      `Each group needs at least ${priorMinimum} deals in the baseline and ${recentMinimum} in the selected cohort.`,
    lowSample > 0 && `${lowSample} ${lowSample === 1 ? 'group' : 'groups'} fell below the minimum sample.`,
    missingBaseline > 0 && `${missingBaseline} ${missingBaseline === 1 ? 'group lacks' : 'groups lack'} a comparable value or a nonzero denominator.`,
    !comparisons.length && !missingBaseline && !lowSample &&
      (regional ? 'No regions qualify for this comparison.' : 'No recorded deals match these cohorts.'),
  ].filter(Boolean).join('\n\n');
}

function revenueDrivers({ left, right }: ExplorationCalculation, results: Result[], format: Format) {
  const current = results[left.query], baseline = results[right.query];
  const recent = current.total, earlier = baseline.total;
  if (!recent?.count || !earlier?.count || recent.revenue == null || earlier.revenue == null) return 'Both periods need recorded deals to compare average deal size.';
  const delta = recent.revenue - earlier.revenue;
  const volume = Math.round((recent.count - earlier.count) * earlier.revenue / earlier.count);
  const value = delta - volume;
  const signed = (cents: number) => `${cents > 0 ? '+' : ''}${format('revenue', cents, current.unit)}`;
  return [
    '### What Drove the Revenue Change',
    `${label(current.scope)} compared with ${baseline.scope}. Revenue changed by **${signed(delta)}**.`,
    `Deal count went from ${earlier.count} to ${recent.count} and contributed **${signed(volume)}** at the earlier average deal size.`,
    `Average deal size went from ${format('average', earlier.revenue / earlier.count, current.unit)} to ${format('average', recent.revenue / recent.count, current.unit)} and contributed **${signed(value)}** across the recent deals.`,
  ].join('\n\n');
}

function selectedGroups({ query, groups, excludedGroups }: Result, metric: ExplorationMetric) {
  if (groups.length === 1) return groups[0].label;
  if (query.groupBy.length !== 1 || !groups.length) return 'the selected groups';
  const [field] = query.groupBy;
  const plurals: Partial<Record<ExplorationDimension, string>> = { country: 'countries', currency: 'currencies', deal: 'deals' };
  const plural = plurals[field] ?? `${dimensionName(field)}s`;
  return query.sortBy === metric && !query.ascending
    ? `the top ${groups.length} ${excludedGroups ? 'eligible ' : ''}${plural}` : `the ${groups.length} ${plural} shown`;
}

function rankingMembership(current: Available, prior: Available) {
  const ranks = (result: Available) => new Map(result.allGroups
    .filter(group => result.query.minDealsBy || group.values.count >= (result.query.minDeals ?? 0))
    .map((group, index) => [group.key, index + 1] as const));
  const oldRanks = ranks(prior), newRanks = ranks(current);
  const currentTop = new Set(current.groups.map(group => group.key));
  const priorTop = new Set(prior.groups.map(group => group.key));
  const dropped = prior.groups.filter(group => !currentTop.has(group.key)).map(group => ({
    group, next: current.allGroups.find(item => item.key === group.key), rank: newRanks.get(group.key),
  }));
  const entered = current.groups.filter(group => !priorTop.has(group.key)).map(group => ({ group, rank: oldRanks.get(group.key) }));
  return { dropped, entered };
}

function compareMembership({ left, right }: ExplorationCalculation, results: Result[], format: Format) {
  const current = results[left.query], prior = results[right.query];
  if (current.limited || prior.limited) return 'The recorded results do not support this ranking comparison.';
  const changes = rankingMembership(current, prior);
  const dropped = changes.dropped.map(({ group, next, rank }) => {
    const status = rank ? `Outranked. Now ranked ${rank} with ${format(left.metric, next?.values[left.metric], current.unit)}.`
      : next ? 'Fell below the minimum deal count.' : 'No qualifying deals.';
    return [group.label, format(right.metric, group.values[right.metric], prior.unit), status];
  });
  const entered = changes.entered.map(({ group, rank }) =>
    [group.label, format(left.metric, group.values[left.metric], current.unit), rank ? `Previously ranked ${rank}.` : 'Previously ineligible.']);
  if (!dropped.length && !entered.length) return 'The same groups ranked in both lists.';
  return ['### Changes in the Ranking',
    dropped.length && table(['Dropped Out', 'Previous Value', 'What Changed'], dropped, 1, 2),
    entered.length && table(['Moved In', 'Current Value', 'What Changed'], entered, 1, 2),
  ].filter(Boolean).join('\n\n');
}

const scopeSuffix = (parts: string[]) => parts.length ? ` (${parts.join(', ')})` : '';

function derived(calculation: ExplorationCalculation, results: Result[], format: Format, issues: string[]) {
  if (calculation.operation === 'group_membership') return compareMembership(calculation, results, format);
  if (calculation.operation === 'revenue_drivers') {
    if (!results[calculation.left.query].total?.count || !results[calculation.right.query].total?.count) {
      issues.push('At least one comparison window lacks deals for a volume and average-size decomposition.');
    }
    return revenueDrivers(calculation, results, format);
  }
  if (['group_change', 'group_delta', 'group_share'].includes(calculation.operation)) return compareGroups(calculation, results, format);
  const read = (reference: ExplorationReference) => {
    const result = results[reference.query];
    const shown = reference.row === 'shown';
    const group = typeof reference.row === 'number' ? result.groups[reference.row]
      : typeof reference.row === 'string' && !shown ? result.allGroups.find(entry =>
        entry.key === JSON.stringify([reference.row]) && (!result.query.minDeals || result.query.minDealsBy ||
          entry.values.count >= result.query.minDeals)) : undefined;
    return {
      value: reference.row === null ? result.total?.[reference.metric] : shown && result.total
        ? result.groups.reduce((sum, entry) => sum + (entry.values[reference.metric] ?? 0), 0) : group?.values[reference.metric],
      unit: result.unit,
      subject: shown ? selectedGroups(result, reference.metric) : group?.label,
      period: calendarPeriod(result.query),
      parts: result.regionalSample ? [...result.parts,
        result.regionalSample.length ? `qualifying regions ${result.regionalSample.map(escape).join(' and ')}` : 'no qualifying regions'] : result.parts,
    };
  };
  const { left, right, operation } = calculation;
  const a = read(left), b = read(right);
  const common = a.parts.filter(part => b.parts.includes(part));
  const period = a.period && a.period === b.period ? a.period : '';
  const operandLabel = (operand: ReturnType<typeof read>, metric: ExplorationMetric) => [measures[metric].toLowerCase(), operand.subject && `for ${operand.subject}`]
    .filter(Boolean).join(' ') + scopeSuffix(operand.parts.filter(part => !common.includes(part)));
  const aLabel = operandLabel(a, left.metric), bLabel = operandLabel(b, right.metric);
  const shared = common.filter(part => part !== period);
  const sentence = (subject: string, predicate: string, filters = shared) =>
    `${period ? `In ${period}, ${subject}` : label(subject)} ${predicate}${scopeSuffix(filters)}.`;
  const money = monetary.has(left.metric);
  const titles: Partial<Record<ExplorationCalculation['operation'], string>> = {
    share: 'Share', change: 'Percentage change', difference: 'Difference', ratio: 'Ratio', sum: 'Sum',
  };
  const title = titles[operation] ?? 'Calculation';
  let value;
  if (a.value == null || b.value == null) issues.push(`${title} needs a result that was unavailable in the requested scope.`);
  if (a.value != null && b.value != null) {
    if (operation === 'sum') value = format(left.metric, a.value + b.value, a.unit);
    else if (operation === 'difference') value = format(left.metric, a.value - b.value, a.unit);
    else if (b.value !== 0) {
      if (operation === 'change') {
        const delta = a.value - b.value;
        value = `${percent.format(delta / b.value)} (${delta > 0 ? '+' : ''}${format(left.metric, delta, a.unit)})`;
      }
      if (operation === 'share') value = percent.format(a.value / b.value);
      if (operation === 'ratio') {
        const sameUnit = money === monetary.has(right.metric);
        value = sameUnit ? `${numeric.format(a.value / b.value)}×` : money
          ? `${format(left.metric, a.value / b.value, a.unit)} per unit`
          : `${numeric.format(a.value * 100 / b.value)} per currency unit`;
      }
    } else {
      issues.push(`${title} has a zero denominator in the requested scope.`);
    }
  }
  if (!value) return sentence(`the ${title.toLowerCase()}`, `is unavailable for ${aLabel} and ${bLabel}${b.value === 0 ? ' because the calculation has a zero denominator' : ''}`);
  if (operation === 'share') {
    const share = `accounted for **${value}** of`;
    const sameScope = a.parts.length === b.parts.length && common.length === a.parts.length;
    const compact = a.subject && sameScope && right.row === null && left.metric === right.metric && ['revenue', 'count'].includes(left.metric);
    let finding = sentence(aLabel, `${share} ${bLabel}`);
    if (compact) {
      const region = results[right.query].query.terms.find(term => term.field === 'region' && term.operator === 'in' && term.values.length === 1)?.values[0];
      const regionFilter = region && `region ${escape(region)}`;
      const revenue = left.metric === 'revenue';
      const total = region ? `${escape(region)}’s ${revenue ? 'revenue' : 'deals'}` : revenue ? 'total revenue' : 'all deals';
      finding = sentence(a.subject ?? aLabel, `${share} ${total}`, shared.filter(part => part !== regionFilter));
    }
    return `${finding} That’s ${format(left.metric, a.value, a.unit)} out of ${format(right.metric, b.value, b.unit)}.`;
  }
  if (operation === 'difference' && left.metric === right.metric && a.value != null && b.value != null) {
    if (a.value === b.value) return sentence(`the values for ${aLabel} and ${bLabel}`, 'were equal');
    const higher = a.value > b.value ? a : b;
    const lower = higher === a ? b : a;
    return sentence(operandLabel(higher, left.metric), `was **${format(left.metric, Math.abs(a.value - b.value), a.unit)}** higher than ${operandLabel(lower, left.metric)}`);
  }
  return sentence(`the ${title.toLowerCase()} for ${aLabel} compared with ${bLabel}`, `was **${value}**`);
}

function usesTopGroupShare({ operation, left, right }: ExplorationCalculation, results: Result[]) {
  if (operation !== 'share' || right.row !== null || left.metric !== right.metric) return false;
  const numerator = results[left.query], denominator = results[right.query];
  const { query } = numerator;
  const firstGroup = left.row === 0 || (left.row === 'shown' && query.limit === 1);
  return firstGroup && query.groupBy.length === 1 && query.sortBy === left.metric && !query.ascending &&
    !numerator.limited && !denominator.limited && numerator.scope === denominator.scope && numerator.unit === denominator.unit &&
    JSON.stringify(numerator.regionalSample) === JSON.stringify(denominator.regionalSample);
}

function compareShares(calculations: ExplorationCalculation[], results: Result[], cohortNames: Map<Result, string>) {
  const comparable = new Map<string, Map<string, number>>();
  for (const calculation of calculations) {
    const { operation, left, right } = calculation;
    const firstGroup = usesTopGroupShare(calculation, results);
    if (!firstGroup && (operation !== 'share' || left.query !== right.query || left.row !== 'shown' || right.row !== null || left.metric !== right.metric)) continue;
    const result = results[left.query];
    const denominator = result.total?.[right.metric];
    if (!denominator) continue;
    const { query } = result;
    const key = JSON.stringify([left.metric, query.groupBy, firstGroup ? 1 : query.limit, query.sortBy, query.ascending]);
    const groups = firstGroup ? result.groups.slice(0, 1) : result.groups;
    const ratio = groups.reduce((n, group) => n + (group.values[left.metric] ?? 0), 0) / denominator;
    let values = comparable.get(key);
    if (!values) comparable.set(key, values = new Map());
    values.set(cohortNames.get(result) ?? result.scope, ratio);
  }
  return [...comparable.values()].filter(shares => shares.size > 1).map(shares => {
    const ranked = [...shares].sort((a, b) => b[1] - a[1]);
    const [[scope, highest]] = ranked;
    const [lowestScope, lowest] = ranked[ranked.length - 1];
    return highest === lowest ? `The comparable shares are tied at ${percent.format(highest)}.`
      : `${scope} had the highest share at **${percent.format(highest)}**, ${numeric.format((highest - lowest) * 100)} percentage points above ${lowestScope} using unrounded shares.`;
  });
}

const listNames = new Intl.ListFormat('en-US');

function remainingGroupsAnswer(question: string | undefined, results: Result[], plan: ExplorationPlan) {
  const [result] = results;
  if (!asksForRemainingGroups.test(question ?? '') || results.length !== 1 || plan.calculations.length || result.limited ||
      result.query.groupBy.length !== 1 || !result.query.terms.some(term => term.field === result.query.groupBy[0] && term.operator === 'exclude') ||
      result.query.showDeals) return '';
  const names = result.groups.map(group => group.label);
  if (!names.length) return 'No other groups match that scope.';
  if (names.length === 1) return `The ${result.groupCount === 1 ? 'other one' : 'next one'} is ${names[0]}.`;
  return `The ${result.groupCount === names.length ? 'other' : 'next'} ${names.length} are ${listNames.format(names)}.`;
}

function rankingBaseline(plan: ExplorationPlan, previous?: ExplorationPlan | null) {
  if (plan.queries.length !== 1 || previous?.queries.length !== 1 || plan.calculations.length || previous.calculations.length) return null;
  const [current] = plan.queries, [prior] = previous.queries;
  if (!current.sortBy || current.sortBy !== prior.sortBy || current.ascending !== prior.ascending ||
      !current.groupBy.length || current.groupBy.includes('deal') || current.groupBy.join() !== prior.groupBy.join() ||
      !current.limit || current.limit !== prior.limit || effectiveCurrency(current, plan.currency) !== effectiveCurrency(prior, previous.currency)) return null;
  return JSON.stringify(current) !== JSON.stringify(prior) ? prior : null;
}

function rankingChangeLead(current: Result, prior?: Result | null) {
  if (!prior || current.limited || prior.limited) return '';
  const { dropped, entered } = rankingMembership(current, prior);
  if (!dropped.length && !entered.length) {
    const [leader] = current.groups, [oldLeader] = prior.groups;
    if (leader && !oldLeader) return `${leader.label} now ranks first.`;
    return leader && oldLeader && leader.key !== oldLeader.key ? `${leader.label} moved into first place, ahead of ${oldLeader.label}.` : '';
  }
  const left = Map.groupBy(dropped, ({ next, rank }) => rank ? 'after being outranked' : next
    ? 'after falling below the deal-count minimum' : 'with no qualifying deals in the updated scope');
  return [
    ...[...left].map(([reason, groups]) =>
      `${listNames.format(groups.map(({ group }) => group.label))} dropped out ${reason}.`),
    entered.length && `${listNames.format(entered.map(({ group }) => group.label))} moved into the ranking.`,
  ].filter(Boolean).join(' ');
}

function rankingActivity(
  { operation, left, right }: ExplorationCalculation, results: Result[], calculations: readonly ExplorationCalculation[],
) {
  const current = results[left.query], earlier = results[right.query];
  if (current.limited || earlier.limited) return ['A sales lookup was incomplete, so this ranking could not be calculated.'];

  const { query } = current;
  const group = query.groupBy.map(dimensionName).join(' and ');
  const metric = measures[left.metric].toLowerCase();
  const previousPeriod = calendarPeriod(earlier.query);
  const currentPeriod = calendarPeriod(query);
  const comparison = previousPeriod && currentPeriod && previousPeriod !== currentPeriod
    ? ` from ${previousPeriod} to ${currentPeriod}` : '';
  const dollars = monetary.has(left.metric) && [null, 'USD', 'CAD'].includes(current.unit);
  const change = operation === 'group_change' ? 'percentage change' : dollars ? 'dollar change' : 'change';
  const sameMinimum = query.minDeals && query.minDeals === earlier.query.minDeals && query.minDealsBy === earlier.query.minDealsBy;
  const eligibility = sameMinimum ? `Required at least ${query.minDeals} qualifying deals per ${query.minDealsBy ?? group} in each period.` : '';
  const sharedCutoff = query.minCents != null && query.minCents === earlier.query.minCents
    && query.amountBasis === earlier.query.amountBasis;
  const cutoff = sharedCutoff && query.minCents != null
    ? `using deals worth at least ${query.amountBasis === 'usd' ? '$' : ''}${numeric.format(query.minCents / 100)}${query.amountBasis === 'usd' ? ' USD equivalent' : current.unit ? ` ${current.unit}` : ''}`
    : '';
  const rankingScope = (result: Result) => {
    const { from, until, terms, minDeals, minDealsBy, groupBy, dropLargest, customerHistory } = result.query;
    return JSON.stringify({ from, until, terms, minDeals, minDealsBy, groupBy, dropLargest, customerHistory, unit: result.unit });
  };
  const hasBound = (result: Result) => result.query.minCents != null || result.query.maxCents != null;
  const comparesCutoff = !hasBound(current) && !hasBound(earlier) && calculations.some(candidate => {
    if (candidate.operation !== operation || candidate.left.metric !== left.metric || candidate.right.metric !== right.metric) return false;
    const otherCurrent = results[candidate.left.query], otherEarlier = results[candidate.right.query];
    return !otherCurrent.limited && !otherEarlier.limited && (hasBound(otherCurrent) || hasBound(otherEarlier)) &&
      rankingScope(otherCurrent) === rankingScope(current) && rankingScope(otherEarlier) === rankingScope(earlier);
  });
  return [
    eligibility,
    comparesCutoff ? `Ran the same ranking across all deal sizes to check whether the cutoff changed who led.`
      : `Ranked each ${group} by the ${change} in ${metric}${comparison}${cutoff ? `, ${cutoff}` : ''}.`,
  ].filter(Boolean);
}

function timeValue(period: string) {
  const quarter = period.match(/^(\d{4}) Q([1-4])$/);
  return Date.parse(quarter ? `${quarter[1]}-${String(Number(quarter[2]) * 3 - 2).padStart(2, '0')}-01` : period);
}

function visualFor(plan: ExplorationPlan, results: Result[], names: Map<Result, string>, question?: string): ChatVisual | undefined {
  if (plan.visual === false) return;
  const explicit = requestsSalesVisual(question ?? '');
  const query = results.findIndex(result => !result.limited && result.groups.length && !result.query.groupBy.includes('deal'));
  const fallback = results[query];
  const kind = /\bdiagram\b/i.test(question ?? '') && fallback?.query.groupBy.length === 2 ? 'tree'
    : fallback?.query.groupBy.length === 1 && timeDimensions.some(field => field === fallback.query.groupBy[0]) ? 'line' : 'bar';
  const fullTimeSeries = kind === 'line' && results.length === 1 && fallback.groups.length >= 3 &&
    !fallback.limited && fallback.groupCount === fallback.groups.length;
  const rankedGroups = kind === 'bar' && results.length === 1 && fallback?.query.groupBy.length === 1 &&
    fallback.query.sortBy !== null && fallback.groups.length >= 3;
  const selection = plan.visual ?? ((explicit || fullTimeSeries || rankedGroups) && { kind, query: query < 0 ? null : query,
    metric: fallback?.query.sortBy ?? fallback?.query.metrics[0] ?? plan.queries[0].metrics[0] } as const);
  if (!selection || !validVisualPlan(selection, plan.queries, plan.currency)) return;
  const { metric } = selection;
  const result = selection.query === null ? undefined : results[selection.query];
  if (result?.limited) return;
  const points: ChatVisualPoint[] = [];
  if (result) {
    for (const group of result.groups) {
      const value = group.values[metric];
      if (value == null) continue;
      const labels: string[] = JSON.parse(group.key);
      if (selection.kind === 'tree') points.push({ group: labels[0], label: labels[1], value });
      else if (selection.kind === 'line') points.push({ label: labels[0], time: timeValue(labels[0]), value });
      else points.push({ label: labels.join(' · '), value });
    }
  } else {
    for (const cohort of results) {
      const value = cohort.total?.[metric];
      if (value != null) points.push({ label: names.get(cohort) ?? cohort.scope, value });
    }
  }
  if (!points.length || (selection.kind === 'line' && points.some(point => !Number.isFinite(point.time)))) return;
  if (selection.kind === 'line') points.sort((a, b) => a.time! - b.time!);
  const unit = result ? result.unit : results[0].unit;
  const currency = (Object.keys(rates) as Currency[]).find(code => code === unit) ?? 'USD';
  const by = result ? result.query.groupBy.map(dimensionName).join(' and ') : 'scope';
  return { kind: selection.kind, title: `${heading(measures[metric])} by ${heading(by)}`,
    scope: result?.scope ?? 'Comparison of the scopes shown', points,
    ...(monetary.has(metric) && { currency, usdEquivalent: !unit }),
    ...(result?.groupCount !== undefined && result.groupCount > result.groups.length && { truncated: true }) };
}

export async function runExploration(store: Store, plan: ExplorationPlan, now: Date, record: TraceRecorder, question?: string, previous?: ExplorationPlan | null) {
  const cutoff = new Date(now.getTime() + 1).toISOString();
  const baseline = rankingBaseline(plan, previous);
  const customerSets = new Map<string, Set<string> | null>();
  for (const { customerHistory } of baseline ? [...plan.queries, baseline] : plan.queries) {
    if (!customerHistory || customerSets.has(customerHistory.before)) continue;
    const end = `${customerHistory.before}T00:00:00.000Z`;
    const rows = await store.explorationRows(epoch, end < cutoff ? end : cutoff, rowLimit + 1);
    customerSets.set(customerHistory.before, rows.length <= rowLimit ? new Set(rows.map(row => row.customer.trim().toLowerCase())) : null);
  }
  const [reads, baselineRead] = await Promise.all([
    Promise.all(plan.queries.map(query => readQuery(store, query, plan.currency, cutoff, customerSets))),
    baseline && readQuery(store, baseline, previous?.currency ?? null, cutoff, customerSets),
  ]);
  const samples = regionalSamples(reads, plan.calculations);
  const results = reads.map((read, index) => summarizeQuery(read, samples[index]));
  const directAnswer = remainingGroupsAnswer(question, results, plan);
  const rankingLead = rankingChangeLead(results[0], baselineRead && summarizeQuery(baselineRead, regionalSamples([baselineRead], [])[0]));
  const currencies = new Map<string, Intl.NumberFormat>();
  function format(metric: ExplorationMetric, value: number | null | undefined, unit?: string | null) {
    if (value == null) return 'Unavailable';
    if (!monetary.has(metric)) return numeric.format(value);
    const code = unit ?? 'USD';
    let formatter = currencies.get(code);
    if (!formatter) {
      formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: code, currencyDisplay: 'code' });
      currencies.set(code, formatter);
    }
    return formatter.format(value / 100).replaceAll('\u00a0', ' ');
  }
  const issues = results.flatMap((result, index) => result.limited
    ? [`Query ${index + 1} exceeded the candidate row limit.`] : []);
  const shareMetrics = new Map<number, ExplorationMetric>();
  const comparedGroups = new Set<number>();
  for (const calc of plan.calculations) {
    if (usesTopGroupShare(calc, results)) shareMetrics.set(calc.left.query, calc.left.metric);
    if (['group_change', 'group_delta', 'group_share'].includes(calc.operation)) {
      const left = results[calc.left.query], right = results[calc.right.query];
      if (!left.limited && !right.limited && left.query.metrics.every(metric => [calc.left.metric, 'count'].includes(metric)) &&
          right.query.metrics.every(metric => [calc.right.metric, 'count'].includes(metric)) && left.query.minDealsBy == null && right.query.minDealsBy == null) {
        comparedGroups.add(calc.left.query);
        comparedGroups.add(calc.right.query);
      }
    }
  }
  const findings = plan.calculations.map(calc => derived(calc, results, format, issues));
  const eligible = results.filter(result => !result.limited);
  const scopes = eligible.map(result => result.parts);
  const commonScope = eligible.length > 1 ? scopes[0].filter(part => scopes.every(parts => parts.includes(part))) : [];
  const cohortNames = new Map<Result, string>(eligible.map((result, i) => {
    const specific = scopes[i].filter(part => !commonScope.includes(part)).map(part => part.replace(/^currency (?=[A-Z]{3}$)/, ''));
    if (result.regionalSample) specific.push(result.regionalSample.length ? result.regionalSample.map(escape).join(' and ') : 'No qualifying regions');
    const mixedUnits = eligible.some(other => other.scope === result.scope && other.unit !== result.unit &&
      other.query.metrics.some(metric => monetary.has(metric) && result.query.metrics.includes(metric)));
    if (mixedUnits) specific.push(result.unit ? `recorded ${result.unit}` : 'USD equivalents');
    return [result, label(specific.join(', ') || 'All matching sales')];
  }));
  const visual = visualFor(plan, results, cohortNames, question);
  const shareComparisons = compareShares(plan.calculations, results, cohortNames);
  const cohorts = Map.groupBy(eligible, result => cohortNames.get(result) ?? result.scope);
  const cohortMetrics = [...new Set(eligible.flatMap(result => result.query.metrics))];
  const topGroups = [...new Set([...shareMetrics].map(([index, metric]) => `${results[index].query.groupBy[0]}:${metric}`))];
  const topColumns = topGroups.length === 1 ? topGroups[0].split(':') as [ExplorationDimension, ExplorationMetric] : null;
  const topHeaders = topColumns ? [`Top ${heading(dimensionName(topColumns[0]))}`, `Top ${heading(measures[topColumns[1]])}`, `${heading(measures[topColumns[1]])} Share`] : [];
  const summaryRows = [...cohorts].map(([scope, entries]) => {
    const values = cohortMetrics.map(metric => {
      const result = entries.find(entry => entry.query.metrics.includes(metric));
      return result ? format(metric, result.total[metric], result.unit) : '—';
    });
    if (topColumns) {
      const result = entries.find(entry => shareMetrics.has(results.indexOf(entry)));
      const top = result?.groups[0];
      const metric = topColumns[1];
      values.push(top?.label ?? '—', top && result ? format(metric, top.values[metric], result.unit) : '—',
        top && result?.total[metric] ? percent.format((top.values[metric] ?? 0) / result.total[metric]) : '—');
    }
    return [scope, ...values];
  });
  const [single] = eligible;
  const groupField = results.length === 1 && single?.query.groupBy.length === 1 && single.query.groupBy[0];
  const displayedGroups = isField(groupField) && single.groups.length && !plan.calculations.length && {
    field: groupField, values: single.groups.map(group => JSON.parse(group.key)[0]),
  };
  const oneMeasure = results.length === 1 && single?.query.metrics.length === 1 && !single.query.groupBy.length && !plan.calculations.length;
  const metric = oneMeasure ? single.query.metrics[0] : undefined;
  const summary = metric && single.total[metric] != null
    ? `The ${measures[metric].toLowerCase()} was **${format(metric, single.total[metric], single.unit)}**.${single.parts.length ? ` This covers ${single.scope}.` : ''}`
    : table(['Scope', ...cohortMetrics.map(metric => heading(measures[metric])), ...topHeaders], summaryRows, 1,
      topColumns ? cohortMetrics.length + 1 : null);
  const details = results.map((result, index) => {
    const { query, scope, total, groups, groupCount, limited, deals, unit, removed, excludedGroups, regionalSample } = result;
    if (limited) return `The scope (${scope}) reaches more than ${numeric.format(rowLimit)} candidate transactions. Narrow its dates to calculate this part.`;
    const grouped = query.groupBy.length && !comparedGroups.has(index) && !(topColumns && shareMetrics.has(index) && query.metrics.length === 1);
    const columns = query.metrics.map(metric => heading(measures[metric]));
    const rows = groups.map(group => [group.label, ...query.metrics.map(metric => format(metric, group.values[metric], unit))]);
    const scopeName = cohortNames.get(result);
    const shareMetric = shareMetrics.get(index);
    const name = topColumns && grouped && shareMetric
      ? `${heading(measures[shareMetric])} by ${heading(dimensionName(query.groupBy[0]))} (${scopeName})`
      : scopeName;
    const visible = [
      regionalSample && (regionalSample.length
        ? `${regionalSample.map(escape).join(', ')} met the minimum of ${query.minDeals} closed deals per region.`
        : `No regions meet the ${query.minDeals}-deal regional minimum.`),
      !total.count && !regionalSample && 'No recorded deals match this scope.',
      grouped && groups.length > 0 && !directAnswer && !(topColumns && shareMetric) && `The table groups deals by ${query.groupBy.map(dimensionName).join(' and ')}${query.sortBy ? ` and sorts by ${measures[query.sortBy].toLowerCase()}, ${query.ascending ? 'lowest first' : 'highest first'}` : ''}.`,
      excludedGroups > 0 && `${groupCount} of ${groupCount + excludedGroups} ${query.groupBy.map(dimensionName).join(' and ')} ${excludedGroups + groupCount === 1 ? 'group' : 'groups'} met the minimum of ${query.minDeals} matching deals.`,
      grouped && groupCount > groups.length && `The table shows ${groups.length} of ${groupCount} groups.`,
      grouped && table([heading(query.groupBy.map(dimensionName).join(' / ')), ...columns], rows, 1),
      removed.length > 0 && ['**Removed Largest Deals**', table(['Customer', 'Date (UTC)', 'Amount'], removed.map(row => [
        `[${escape(row.customer)}](${transactionViewUrl({ transactionId: row.id })})`, row.date.slice(0, 10),
        format('revenue', unit ? row.amountCents : usdCents(row), unit),
      ]), 2)].join('\n\n'),
      deals.length > 0 && [`**Most Recent Deals** (${deals.length} of ${numeric.format(total.count)})`,
        table(['Customer', 'Sales Rep', 'Date (UTC)', 'Recorded Amount'], deals.map(row => [escape(row.customer), escape(row.rep),
          row.date.slice(0, 10), format('revenue', row.amountCents, row.currency)]), 3)].join('\n\n'),
    ].filter(Boolean);
    return visible.length ? [`### ${name}`, ...visible].join('\n\n') : '';
  });
  const sources = new Map(eligible.filter(result => result.source).map(result => [result.source, cohortNames.get(result)]));
  const links = [...sources].map(([url, name]) => `[${sources.size > 1 ? `${name} Transactions` : 'View matching transactions'}](${url})`).join('\n\n');
  const calculations = findings.filter((_, index) => !topColumns || !usesTopGroupShare(plan.calculations[index], results));
  const evidence = [...findings, ...shareComparisons];
  const activity = [
    ...[...customerSets.keys()].map(date => `Looked up customer sales before ${date} to identify returning customers.`),
    ...(baselineRead ? ['Looked up the sales behind the previous ranking.'] : []),
    ...results.map(result => result.limited ? `The sales lookup for ${result.scope} reached its limit.`
      : `Looked up ${numeric.format(result.total.count)} matching ${result.total.count === 1 ? 'deal' : 'deals'} for ${result.scope}.`),
    ...plan.calculations.flatMap(calculation => {
      const { operation, left } = calculation;
      if (operation === 'group_delta' || operation === 'group_change') return rankingActivity(calculation, results, plan.calculations);
      const result = results[left.query];
      const scope = cohortNames.get(result);
      const step = usesTopGroupShare(calculation, results)
        ? `Calculated the top ${dimensionName(result.query.groupBy[0])}’s share of ${measures[left.metric].toLowerCase()}`
        : calculationActivity[operation];
      return `${step}${scope && scope !== 'All matching sales' ? ` for ${scope}` : ''}.`;
    }),
    ...(shareComparisons.length ? ['Compared the shares across the groups.'] : []),
  ];
  const queryCount = results.length + Number(Boolean(baselineRead));
  record({
    operation: 'exploration', queryCount, calculationCount: findings.length + shareComparisons.length,
    count: results.reduce((sum, result) => sum + (result.total?.count ?? 0), 0),
    limited: results.some(result => result.limited),
  });
  const unitNote = results.every(result => result.unit)
    ? 'Amounts are shown in their recorded currencies.'
    : results.some(result => result.unit)
      ? 'Figures use the indicated recorded currencies or USD equivalents.'
      : 'Monetary figures use recorded USD equivalents.';
  const basisNote = results.some(({ query }) => query.minCents !== null || query.maxCents !== null)
    ? ' The deal-size thresholds use recorded amounts unless marked USD equivalent.' : '';
  const scope = `${unitNote} Dates and times use UTC.${basisNote}`;
  const sharedScope = commonScope.length ? `The comparison covers ${commonScope.join(', ')}.` : '';
  const message = directAnswer || rankingLead || (results.every(result => result.limited)
    ? 'Narrow the date range to calculate this analysis.' : shareComparisons[0]?.replaceAll('**', '') ?? 'Here’s what the recorded sales show.');
  const [read] = reads;
  const relatedObservation = reads.length === 1 && !plan.calculations.length && !read.limited &&
    !read.query.minDeals && !read.query.customerHistory && !read.query.dropLargest
    ? relatedSalesObservation(read.rows, Boolean(read.unit), read.query) : undefined;
  return {
    relatedObservation,
    ...(visual && { visual }),
    ...(displayedGroups && { [salesDisplayedGroups]: displayedGroups }),
    ...(rankingLead && { [salesOpening]: rankingLead }),
    ...(!directAnswer && (plan.summarize || issues.length) && { [salesEvidence]: evidence, [salesExploration]: { shareComparisons } }),
    ...(issues.length && { [salesExecutionIssues]: issues }),
    kind: 'note', confidence: 'Medium', message,
    interpretation: directAnswer ? undefined : [...Map.groupBy(plan.queries, query => [scopeText(query, plan.currency, String),
      query.minDealsBy && `At least ${query.minDeals} closes per region`].filter(Boolean).join('. '))].map(([constraint, queries]) => {
      const metrics = new Set(queries.flatMap(query => query.metrics.map(metric =>
        measures[metric] + (query.groupBy.length ? ` by ${query.groupBy.map(dimensionName).join(' and ')}` : ''))));
      return `${[...metrics].join(', ')} (${constraint})`;
    }),
    markdown: [directAnswer || rankingLead, sharedScope, !directAnswer && summary, ...calculations, ...shareComparisons,
      ...details, (plan.visual !== false && requestsSalesVisual(question ?? '') && !visual) && 'There are no comparable results for a chart in this scope.',
      scope, links && `### Source Transactions\n\n${links}`].filter(Boolean).join('\n\n'),
    trace: { route: 'Sales exploration', steps: activity, reason: `Ran ${queryCount} bounded read-only sales queries and ${findings.length + shareComparisons.length} derived calculations. The transaction table was left as-is.` },
  };
}

export function makeExploration(queries: Partial<ExplorationQuery>[]): ExplorationPlan {
  return { currency: null, calculations: [], queries: queries.map(query => ({
    terms: [], from: null, until: null, minCents: null, maxCents: null, groupBy: [], metrics: ['revenue'],
    sortBy: null, ascending: false, limit: null, showDeals: false, minDeals: null, ...queryOptions, ...query,
  })) };
}
