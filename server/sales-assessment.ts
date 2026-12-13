import { dayMs, isoDay } from '../shared/dates.ts';
import { matchesTransaction, transactionViewUrl, type TransactionFilters } from '../shared/filters.ts';
import { usdCents, type Transaction } from '../shared/money.ts';
import { analysisGroups, groupedTotals, periodFilters, revenueContributions, totals, type AnalysisGroup } from './sales-analysis.ts';
import { salesAssessment, salesEvidence, salesObservedAt } from './sales-explanation.ts';

import type { TraceRecorder } from './telemetry/index.ts';
import type { openStore } from './store.ts';

type AssessmentCheck = (typeof checks)[number];
type AssessmentPlan = { days: number; groups: AnalysisGroup[]; checks: AssessmentCheck[]; filters: TransactionFilters };
type Catalog = Record<AnalysisGroup, string[]>;
type Entity = { field: AnalysisGroup; value: string; alias?: string };
type Funds = (cents: number, signed?: boolean) => string;
type Amount = (transaction: Transaction) => number;

const rowLimit = 10_000;
const checks = ['drivers', 'outliers', 'concentration'] as const;
const groupNames = { region: 'Regions', rep: 'Sales reps', customer: 'Customers', country: 'Countries',
  continent: 'Continents', currency: 'Currencies' };
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const dateTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const escaped = (value: string | number | undefined) => String(value).replace(/[\\`*_<>\[\]]/g, '\\$&').replace(/[\r\n]+/g, ' ');
const link = (label: string, filters: TransactionFilters) => `[${label}](${transactionViewUrl(filters)})`;
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, additionalProperties: false, required: Object.keys(properties) });
const choices = (values: readonly string[]) => ({ type: 'array', items: { type: 'string', enum: values } });
export const assessmentSchema = {
  ...object({
    days: { type: 'integer' },
    groups: choices(analysisGroups),
    checks: choices(checks),
    filters: object(Object.fromEntries(analysisGroups.map(group => [group, { type: ['string', 'null'] }]))),
  }),
  type: ['object', 'null'],
};

export function validateAssessment(input: unknown, catalog: Catalog, entities: Entity[], dates: Pick<TransactionFilters, 'from' | 'until'> | undefined, now: Date): AssessmentPlan | null {
  const plan = input && typeof input === 'object' ? input as Partial<AssessmentPlan> : null;
  if (!plan || typeof plan.days !== 'number' || !Number.isInteger(plan.days) || plan.days < 1 || plan.days > 366) return null;
  const validList = <T extends string>(list: unknown, valid: readonly T[], max: number): list is T[] => Array.isArray(list) && list.length <= max &&
    new Set(list).size === list.length && list.every(value => valid.includes(value));
  if (!validList(plan.groups, analysisGroups, 3) || !validList(plan.checks, checks, checks.length)) return null;
  if (!plan.filters || typeof plan.filters !== 'object' || Array.isArray(plan.filters) || Object.entries(plan.filters).some(([key, value]) => {
        const field = analysisGroups.find(group => group === key);
        return !field || (value != null && (typeof value !== "string" || !catalog[field].includes(value)));
      })) return null;
  const filters = Object.fromEntries(Object.entries(plan.filters).filter(([, value]) => value != null));
  if (!entities.every(({ field, value, alias }) => filters[field] === value || (field === 'currency' && alias === 'dollars'))) return null;
  if (dates?.from || dates?.until) {
    if (dates.until !== isoDay(new Date(now.getTime() + dayMs)) ||
        (Date.parse(dates.until) - Date.parse(dates.from ?? '')) / dayMs !== plan.days) return null;
  }
  return { days: plan.days, groups: plan.groups, checks: plan.checks, filters };
}

function contributorSummary(group: AnalysisGroup, current: Transaction[], baseline: Transaction[], currency: string | undefined, money: Funds) {
  const recent = groupedTotals(current, group, currency);
  const earlier = groupedTotals(baseline, group, currency);
  const changes = [...new Set([...recent.keys(), ...earlier.keys()])].map(name => ({
    name, change: (recent.get(name)?.revenue ?? 0) - (earlier.get(name)?.revenue ?? 0),
  })).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.name.localeCompare(b.name, 'en'));
  const growth = changes.filter(entry => entry.change > 0).slice(0, 2);
  const decline = changes.filter(entry => entry.change < 0).slice(0, 2);
  const describe = ({ name, change }: { name: string; change: number }) => `**${escaped(name)}** ${change > 0 ? 'gained' : 'fell by'} ${money(Math.abs(change))}`;
  const contributions = [...growth, ...decline].map(describe);
  return `- **${groupNames[group]}**. ${contributions.length ? contributions.join('. ') : 'Revenue held steady across groups'}.`;
}

function concentration(current: Transaction[], baseline: Transaction[], amount: Amount, money: Funds) {
  const rank = (rows: Transaction[]) => {
    const sums = new Map<string, { customer: string; cents: number }>();
    for (const row of rows) {
      const key = row.customer.toLowerCase();
      const account = sums.get(key) ?? { customer: row.customer, cents: 0 };
      account.cents += amount(row);
      sums.set(key, account);
    }
    const byRevenue = [...sums.values()].sort((a, b) => b.cents - a.cents || a.customer.localeCompare(b.customer, 'en'));
    return { top: byRevenue[0], share: byRevenue.slice(0, 3).reduce((sum, row) => sum + row.cents, 0) /
      byRevenue.reduce((sum, row) => sum + row.cents, 0) };
  };
  if (!current.length || !baseline.length) return 'Both periods need recorded revenue to assess how customer concentration changed.';
  const a = rank(current), b = rank(baseline);
  const points = (a.share - b.share) * 100;
  const shift = Math.abs(points) < 0.05 ? 'was roughly unchanged' : points > 0
    ? `increased by ${decimal.format(points)} percentage points` : `declined by ${decimal.format(-points)} percentage points`;
  return `The top three customers’ revenue share ${shift}, from **${percent.format(b.share)}** to **${percent.format(a.share)}**. ` +
    `The latest period’s largest customer was **${escaped(a.top.customer)}** at ${money(a.top.cents)}. ` +
    'Two periods show the direction of concentration. They do not establish a long-term dependency or an acceptable risk threshold.';
}

function unusualDeals(current: Transaction[], baseline: Transaction[], amount: Amount, money: Funds) {
  const values = [...current, ...baseline].map(amount).sort((a, b) => a - b);
  if (values.length < 8) return 'The two periods have fewer than 8 deals in total. There is too little history to set an unusually large deal threshold.';
  const quartile = (share: number) => {
    const index = (values.length - 1) * share;
    const left = Math.floor(index);
    return values[left] + (values[Math.ceil(index)] - values[left]) * (index - left);
  };
  const lower = quartile(0.25), upper = quartile(0.75);
  const fence = upper + 1.5 * (upper - lower);
  const high = (rows: Transaction[]) => rows.filter(row => amount(row) > fence).sort((a, b) => amount(b) - amount(a) || a.id.localeCompare(b.id));
  const a = high(current), b = high(baseline);
  const net = (rows: Transaction[]) => rows.reduce((sum, row) => sum + amount(row), 0);
  const grossChange = net(current) - net(baseline);
  const adjustedChange = grossChange - net(a) + net(b);
  const showDeals = (rows: Transaction[], label: string) => rows.slice(0, 3).map(row =>
    `- ${link(escaped(row.customer), { transactionId: row.id })} was ${money(amount(row))} in the ${label}.`);
  return [
    `A deal is unusually large here if it exceeds the pooled 75th percentile plus 1.5 times the interquartile range (${money(fence)}). ` +
      `That flagged **${a.length}** deals in the latest window and **${b.length}** in the preceding window.`,
    `The revenue change was **${money(grossChange, true)}** with all deals and **${money(adjustedChange, true)}** after removing flagged deals from both periods.`,
    ...showDeals(a, 'latest period'), ...showDeals(b, 'preceding period'),
  ].join('\n');
}

export async function runSalesAssessment(store: Pick<ReturnType<typeof openStore>, 'explorationRows'>, plan: AssessmentPlan, now: Date, record: TraceRecorder) {
  const { days, groups, checks: selected, filters } = plan;
  const { current, previous } = periodFilters(filters, { days }, now);
  const candidates = await Promise.all([current, previous].map(window => store.explorationRows(window.from, window.until, rowLimit + 1)));
  if (candidates.some(rows => rows.length > rowLimit)) {
    record({ operation: 'assessment', queryCount: 2, limited: true });
    return { kind: 'note', message: 'One comparison window has more than 10,000 deals. Use a shorter period for this assessment.',
      trace: { route: 'Sales assessment', reason: 'The bounded transaction read reached its row limit.' } };
  }
  const [recent, earlier] = candidates.map((rows, index) => rows.filter(row => matchesTransaction(row, index ? previous : current)));
  const a = totals(recent, filters.currency), b = totals(earlier, filters.currency);
  const currency = filters.currency ?? 'USD';
  const money: Funds = (cents, signed = false) => `${cents < 0 ? '−' : cents > 0 && signed ? '+' : ''}${currency} ${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const amount: Amount = filters.currency ? row => row.amountCents : usdCents;
  const change = a.revenue - b.revenue;
  const headline = `Revenue was **${money(a.revenue)}** versus **${money(b.revenue)}** in the preceding period (${money(change, true)}${b.revenue ? `, ${percent.format(change / b.revenue)}` : ''}).`;
  const drivers = revenueContributions(a, b);
  const driverText = drivers ? `Deal count went from ${b.count} to ${a.count} and average deal size from ${money(b.average)} to ${money(a.average)}. ` +
    `At the earlier average, the change in volume contributed **${money(drivers.countEffect, true)}**. The change in average size contributed **${money(drivers.sizeEffect, true)}**.`
    : `Deal count went from ${b.count} to ${a.count}. Both periods need recorded deals to separate volume from average size.`;
  const sections: Array<false | [string, string]> = [
    ['Revenue and contributors', [headline, selected.includes('drivers') && driverText,
      ...groups.map(group => contributorSummary(group, recent, earlier, filters.currency, money))].filter(Boolean).join('\n\n')],
    selected.includes('outliers') && ['Unusually large transactions', unusualDeals(recent, earlier, amount, money)],
    selected.includes('concentration') && ['Customer concentration', concentration(recent, earlier, amount, money)],
  ];
  const dimensions = Object.entries(filters).filter(([field]) => field !== 'currency').map(([, value]) => escaped(value));
  const scope = `Two adjacent ${days}-day windows ending ${dateTime.format(now)} UTC. ` +
    (filters.currency ? `Amounts use recorded ${filters.currency}.` : 'Amounts use fixed USD-equivalent rates.') +
    (dimensions.length ? ` Includes ${dimensions.join(', ')}.` : '');
  const investigations = [
    groups.length ? 'Review the transactions behind the biggest contributors to see whether their gains came from repeat business or a cluster of larger closes.' :
      'Check whether the change is concentrated in a territory, rep, or account.',
    selected.includes('outliers') && 'Review the flagged deals and whether their size or close timing is typical.',
    selected.includes('concentration') && 'Check how often the largest accounts buy and whether the same accounts dominate across more periods.',
  ].filter(value => typeof value === 'string');
  record({ operation: 'assessment', queryCount: 2, count: a.count, baselineCount: b.count });
  return { [salesAssessment]: investigations, [salesEvidence]: [], [salesObservedAt]: now.toISOString(),
    kind: 'note', message: headline.replaceAll('**', ''), interpretation: [`Compare two adjacent ${days}-day windows`],
    markdown: [scope, ...sections.filter((section): section is [string, string] => Boolean(section)).map(([title, detail], i) => `### ${i + 1}. ${title}\n\n${detail}`),
      [link('Latest period transactions', current), link('Preceding period transactions', previous)].join('\n')].join('\n\n'),
    trace: { route: 'Sales assessment', reason: 'Computed a comparative assessment from two bounded reads of recorded transactions.',
      steps: [
        'Looked up sales for the latest period.',
        'Looked up sales for the preceding period.',
        'Compared total revenue between the periods.',
        ...groups.map(group => `Compared revenue changes by ${group}.`),
        selected.includes('drivers') ? 'Compared the effects of deal volume and average deal size.' : '',
        selected.includes('outliers') ? 'Checked how unusually large deals affected the comparison.' : '',
        selected.includes('concentration') ? 'Compared how much revenue came from the largest customers.' : '',
      ].filter(Boolean) },
  };
}
