import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { transactionViewUrl, type TransactionFilters } from '../shared/filters.ts';
import type { Transaction } from '../shared/money.ts';
import { Icon } from './icon.tsx';
import { TransactionViewLink } from './chat-transaction-preview.tsx';
import { localDateTime, money } from './ui.ts';
import { ReplyDiagram, ReplyVisual } from './chat-visual.tsx';
import { isChatDiagram, isChatVisual, type ChatDiagram, type ChatVisual } from '../shared/chat-visual.ts';

type Deal = Pick<Transaction, 'customer' | 'amountCents' | 'currency' | 'date' | 'rep'> & { id?: string };
type Report =
  | { metric: 'count' | 'reps' | 'repeat'; count: number; deals?: Deal[] }
  | { metric: 'repNames'; names: string[]; deals?: Deal[] }
  | { metric: 'average' | 'largest' | 'revenue'; count: number; cents: number; currency: string; usdEquivalent?: boolean; deal?: Deal; deals?: Deal[] };
type ChartNotes = { total: number; excerpts: Array<{ label: string; details: string; text: string }> };
export type ReplyControls = {
  kind: string;
  filters?: TransactionFilters;
  report?: Report;
  reports?: Report[];
  listTransactions?: boolean;
  transactionPreview?: { deals: Deal[] };
  dealOrder?: string;
  chartNotes?: ChartNotes;
  visual?: ChatVisual;
  diagram?: ChatDiagram;
  relatedObservation?: string;
  notices?: Array<{ message: string }>;
  choices?: string[];
  turnId?: string;
};

function reportText(report: Report) {
  switch (report.metric) {
    case 'count': return report.deals ? '' : `${report.count.toLocaleString('en-US')} matching transactions`;
    case 'reps': return `${report.count.toLocaleString('en-US')} active reps`;
    case 'repNames': return report.names.length
      ? `Sales reps with recorded deals · ${report.names.join(', ')}` : 'No reps have recorded deals in this scope';
    case 'repeat': return `${report.count.toLocaleString('en-US')} repeat customers`;
  }
  if (!report.count && report.metric === 'largest') return 'No matching deals';
  if (!report.count && report.metric === 'average') return 'No matching deals to average';
  const value = money(report.cents, report.currency, 2);
  const label = { average: 'Average deal size', largest: 'Largest deal', revenue: 'Total revenue' }[report.metric];
  const amount = `${value} ${report.usdEquivalent ? 'USD equivalent' : report.currency}`;
  return report.deal
    ? [label, report.deal.customer, amount, report.deal.rep, localDateTime(report.deal.date)].join(' · ')
    : `${label} · ${amount}`;
}

export function reportSummaries(item: Pick<ReplyControls, 'reports' | 'report' | 'listTransactions'>) {
  const reports = item.reports ?? (item.report ? [item.report] : []);
  return reports.filter(report => !item.listTransactions || report.metric !== 'count').map(reportText).filter(Boolean);
}

export function dealAmount(deal: Pick<Deal, 'amountCents' | 'currency'>) {
  return `${money(deal.amountCents, deal.currency, 2)} ${deal.currency}`;
}

function TransactionResults({ item }: { item: ReplyControls }) {
  if (item.kind !== 'apply') return null;
  const deals = item.transactionPreview?.deals ?? item.report?.deals;
  const name = deals?.length ? 'View All' : 'View transactions';
  const order = item.dealOrder === 'smallest' ? 'Smallest deals' : item.dealOrder === 'largest' ? 'Largest deals' : 'Most recent deals';
  return <div className="reply-transactions">
    {!!deals?.length && <ul className="reply-deals" aria-label={order}>
      {deals.map((deal, index) => <li key={deal.id ?? index}>
        <strong data-chat-deal={deal.id ?? ''} data-deal-date={deal.date.slice(0, 10)}>{deal.customer}</strong>
        <span>{dealAmount(deal)}</span>
        <small>{deal.rep} · {localDateTime(deal.date)}</small>
      </li>)}
    </ul>}
    <div className="reply-transaction-footer">
      <TransactionViewLink href={transactionViewUrl(item.filters ?? {})} label={name} />
    </div>
  </div>;
}

function ChartNoteExcerpts({ notes }: { notes?: ChartNotes }) {
  if (!notes?.excerpts.length) return null;
  const remaining = notes.total - notes.excerpts.length;
  return <section className="reply-chart-notes" aria-label="Chart notes">
    <h3><Icon name="note" /> Chart notes</h3>
    <ul>{notes.excerpts.map((note, index) => <li key={index}>
      <strong>{note.label}</strong><small>{note.details}</small><p>{note.text}</p>
    </li>)}</ul>
    {remaining > 0 && <small>{remaining} more. Ask for a specific point or scope.</small>}
  </section>;
}

function Controls({ item, active }: { item: ReplyControls; active: boolean }) {
  return <>
    {reportSummaries(item).map((summary, index) => <p key={index} className="reply-report">{summary}</p>)}
    {isChatVisual(item.visual) ? <ReplyVisual visual={item.visual} /> : null}
    {isChatDiagram(item.diagram) ? <ReplyDiagram diagram={item.diagram} /> : null}
    <TransactionResults item={item} />
    <ChartNoteExcerpts notes={item.chartNotes} />
    {item.relatedObservation && <p className="reply-observation">{item.relatedObservation}</p>}
    {item.notices?.map((notice, index) => <p className="reply-report" key={index}>{notice.message}</p>)}
    {!!item.choices?.length && <div className="choices">
      {item.choices.map(choice => <button className="compact-choice ds-focus" type="button" disabled={!active}
        data-choice={choice} data-reply={item.turnId ?? 'undefined'} key={choice}>{choice}</button>)}
    </div>}
  </>;
}

const roots = new WeakMap<Element, Root>();

export function mountReplyControls(container: HTMLElement, item: ReplyControls, active: boolean) {
  if (!(item.kind === 'apply' || item.report || item.reports?.length || item.chartNotes?.excerpts.length || item.visual || item.diagram ||
      item.relatedObservation || item.notices?.length || item.choices?.length)) return;
  const host = document.createElement('div');
  host.dataset.replyControls = '';
  host.style.display = 'contents';
  container.append(host);
  const root = createRoot(host);
  roots.set(host, root);
  flushSync(() => root.render(<Controls item={item} active={active} />));
}

export function unmountReplyControls(container: ParentNode) {
  for (const host of container.querySelectorAll('[data-reply-controls]')) {
    roots.get(host)?.unmount();
    roots.delete(host);
    host.remove();
  }
}
