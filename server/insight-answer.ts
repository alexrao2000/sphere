import { transactionViewUrl } from '../shared/filters.ts';
import { driftWindow, driftThreshold, minimumBaseline, type detectDrift } from './sales.ts';

import type { Transaction } from '../shared/money.ts';
import type { Telemetry } from './telemetry/index.ts';

type Insight = NonNullable<ReturnType<typeof detectDrift>>;
type InsightStore = { recentInsights(): Promise<Insight[]>; transaction(id: string): Promise<Transaction | undefined> };
type InsightTrace = { route: string; reason: string };

export function answerInsight(text: string, store: InsightStore, telemetry: Telemetry) {
  const explain = /\b(?:why|what (?:triggered|caused)|explain)\b.*\b(?:alert|insight)\b/.test(text);
  const view = /\b(?:show|see|open|view)\b.*\b(?:deal|sale|transaction)\b.*\b(?:behind|triggered|caused)\b/.test(text);
  const latest = /\b(?:latest|last|most recent) (?:alert|insight)\b/.test(text);
  const rule = /\b(?:what are you monitoring|what (?:do|does) (?:you|julie|sphere) monitor)\b/.test(text);
  if (!explain && !view && !latest && !rule) return null;

  const threshold = new Intl.NumberFormat('en-US', { style: 'percent' }).format(driftThreshold);
  const trace = { route: 'Live insights', reason: 'Read the stored sales alert and its triggering transaction.' };
  if (rule) {
    return {
      kind: 'note', confidence: 'High', trace: { ...trace, reason: 'Read the built-in drift rule.' },
      message: `Sphere checks average deal size in each region and currency when a sale is saved. It compares the latest ${driftWindow} deals before and after the sale and flags changes of ${threshold} or more once at least ${minimumBaseline} earlier deals are available. Average deal size can reveal a change in the mix of larger and smaller sales, and comparing within each currency avoids exchange-rate effects.`,
    };
  }

  return telemetry.run('agent.query', async record => {
    const reply = await latestInsight(store, threshold, trace);
    record({ operation: 'insight', count: Number(Boolean(reply.markdown)) });
    return reply;
  });
}

async function latestInsight(store: InsightStore, threshold: string, trace: InsightTrace) {
  const [insight] = await store.recentInsights();
  const row = insight && await store.transaction(insight.id);
  if (!row) return { kind: 'note', confidence: 'High', trace, message: 'There are no recorded sales alerts to investigate yet.' };

  const format = new Intl.NumberFormat('en-US', { style: 'currency', currency: insight.currency, currencyDisplay: 'code' });
  const money = (cents: number) => format.format(cents / 100).replaceAll('\u00a0', ' ');
  const customer = row.customer.replace(/[\\`*_<>[\]]/g, '\\$&').replace(/[\r\n]+/g, ' ');
  const direction = insight.percent < 0 ? 'fell' : 'rose';
  const message = `In the latest recorded alert, average deal size in ${insight.region} (${insight.currency}) ${direction} ${Math.abs(insight.percent)}% from ${money(insight.beforeCents ?? 0)} to ${money(insight.afterCents)}.`;
  const detail = `The ${money(row.amountCents)} sale to ${customer} crossed the ${insight.thresholdPercent ? `${insight.thresholdPercent}%` : threshold} alert threshold. The earlier window had ${insight.sampleSize} deals.`;
  return {
    kind: 'note', confidence: 'High', trace, message,
    markdown: `${message}\n\n${detail}\n\n[View the triggering transaction](${transactionViewUrl({ transactionId: row.id })})`,
  };
}
