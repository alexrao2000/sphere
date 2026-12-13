import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { Transaction } from '../shared/money.ts';
import { icon, localDateTime } from './ui.ts';
import { transactionAmount, transactionMetadata } from './transaction-metadata.ts';

const labels = {
  customer: 'Client name', amountCents: 'Amount', currency: 'Currency',
  region: 'Region', rep: 'Sales rep', country: 'Country',
};
const fields = Object.keys(labels) as (keyof typeof labels)[];
const statuses = {
  cancelled: 'Cancelled', stale: 'Transaction changed. Ask Julie for a new plan.',
  undone: 'Change undone', undo_stale: 'A later change prevents this undo. Open Transaction Change History to review the latest change.',
  undo_unavailable: 'This change is no longer available to undo.',
};
type Change = {
  before?: Transaction | null;
  after?: Transaction | null;
};
export type ChangePlan = Change & {
  id: string;
  status: keyof typeof statuses | 'pending' | 'applied' | 'review_undo';
  workspace?: boolean;
  alreadyUndone?: boolean;
};
export type JournalEntry = Change & { id: string; at: string; undoOf?: string; canUndo: boolean };
export type TransactionCardsItem = {
  approvalId?: string;
  hideUndo?: boolean;
  sandboxPlan?: ChangePlan;
  transactionChanges?: JournalEntry[];
  sandboxMatches?: Transaction[];
  sandboxChanges?: Change[];
};

const fieldValue = (row: Transaction, field: keyof typeof labels) =>
  field === 'amountCents' ? transactionAmount(row) : row[field] || 'Unassigned';
const operation = ({ before, after }: Change) => !before ? 'creation' : !after ? 'deletion' : 'edit';
const changedField = (before?: Transaction | null, after?: Transaction | null) =>
  before && after ? fields.find(key => before[key] !== after[key]) : undefined;
const capitalize = (word: string) => word[0].toUpperCase() + word.slice(1);

function RowSummary({ row }: { row: Transaction }) {
  return <div className="sandbox-row-summary">
    <strong>{row.customer}</strong>
    <div className="transaction-metadata">
      {transactionMetadata(row, { date: true }).map(({ symbol, label, value }) => (
        <span className="transaction-metadata-item" key={symbol}>
          <span dangerouslySetInnerHTML={{ __html: icon(symbol) }} />
          <span className="visually-hidden">{label} </span>
          <span>{value}</span>
        </span>
      ))}
    </div>
  </div>;
}

function UndoButton({ id, action }: { id: string; action: ReturnType<typeof operation> }) {
  const label = `Undo ${capitalize(action)}`;
  return <button className="sandbox-icon sandbox-approve ds-focus" type="button" data-sandbox-decision="undo" data-plan={id}
    aria-label={label} data-tooltip={label} dangerouslySetInnerHTML={{ __html: icon('undo') }} />;
}

const InlineError = () => <p className="sandbox-error" role="alert" hidden />;

function ChangeReview({ plan, approvalId, hideUndo }: { plan: ChangePlan; approvalId?: string; hideUndo?: boolean }) {
  const { id, before, after, status, workspace } = plan;
  const undo = status === 'review_undo';
  const action = operation(plan);
  const title = undo ? `Undo Transaction ${capitalize(action)}` : `${workspace ? 'Transaction' : 'Sandbox'} ${capitalize(action)}`;
  const from = undo ? after : before;
  const to = undo ? before : after;
  const row = from ?? to;
  if (!row) return null;
  const field = changedField(from, to);
  const approveLabel = workspace ? (after ? 'Apply edit' : 'Delete transaction') :
    (after ? 'Apply in sandbox' : 'Delete in sandbox');
  const statusText = status === 'applied' ? (workspace ? 'Change applied' : 'Applied in sandbox') :
    status === 'pending' || undo ? '' : plan.alreadyUndone ? 'This change was already undone.' : statuses[status];
  return <section className={workspace ? 'sandbox-card workspace-change-card' : 'sandbox-card'} aria-label={title}>
    <header><span className="sandbox-card-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon(to ? 'note' : 'trash') }} /><h3>{title}</h3></header>
    <RowSummary row={row} />
    {field && from && to && <dl className="sandbox-diff">
      <dt>{labels[field]}</dt>
      <dd><span>Before</span><strong>{fieldValue(from, field)}</strong></dd>
      <dd><span>After</span><strong>{fieldValue(to, field)}</strong></dd>
    </dl>}
    {!to && (status === 'pending' || undo) && <p className="sandbox-detail">
      Removes this transaction from {workspace ? 'recorded sales' : 'your sandbox'}.
    </p>}
    {undo && !from && <p className="sandbox-detail">Restores the deleted transaction to recorded sales.</p>}
    {status === 'pending' ? <footer>
      <InlineError />
      <button className="sandbox-icon ds-focus" type="button" aria-label={workspace ? 'Cancel transaction change' : 'Cancel sandbox plan'}
        data-sandbox-decision="cancel" data-plan={id} dangerouslySetInnerHTML={{ __html: icon('close') }} />
      <button className="sandbox-approve ds-focus" type="button" data-sandbox-decision="approve" data-plan={id}>{approveLabel}</button>
    </footer> : <>
      {statusText && <p className="sandbox-status" role="status">{statusText}</p>}
      {workspace && !hideUndo && (status === 'applied' || undo) && <footer>
        <InlineError /><UndoButton id={id} action={action} />
      </footer>}
    </>}
    {approvalId && (status === 'pending' || undo) && <p className="sandbox-detail">You can also reply Yes to confirm.</p>}
  </section>;
}

function ChangeHistory({ changes }: { changes: JournalEntry[] }) {
  if (!changes.length) return <p className="sandbox-detail">No transaction changes have been recorded in this browser.</p>;
  return <ul className="sandbox-results transaction-change-history" aria-label="Transaction change history">
    {changes.map(change => {
      const row = change.after ?? change.before;
      if (!row) return null;
      const action = operation(change);
      const field = changedField(change.before, change.after);
      const heading = change.undoOf ? 'Undo' : capitalize(action);
      return <li key={change.id}>
        <div className="transaction-change-details">
          <RowSummary row={row} />
          <div className="transaction-metadata">
            <span className="sandbox-status">{heading}</span>
            <span className="transaction-metadata-item">
              <span dangerouslySetInnerHTML={{ __html: icon('history') }} />
              <span className="visually-hidden">Change time </span>{localDateTime(change.at)}
            </span>
          </div>
          {field && change.before && change.after && <span className="sandbox-status">
            {labels[field]} {fieldValue(change.before, field)} → {fieldValue(change.after, field)}
          </span>}
        </div>
        {change.canUndo && <UndoButton id={change.id} action={action} />}
        <InlineError />
      </li>;
    })}
  </ul>;
}

function TransactionCards({ item, index }: { item: TransactionCardsItem; index: number }) {
  if (item.sandboxPlan) return <ChangeReview plan={item.sandboxPlan} approvalId={item.approvalId} hideUndo={item.hideUndo} />;
  if (item.transactionChanges) return <ChangeHistory changes={item.transactionChanges} />;
  if (item.sandboxMatches) return <ul className="sandbox-results">
    {item.sandboxMatches.map((row, choice) => <li key={row.id}>
      <RowSummary row={row} />
      <button className="sandbox-icon ds-focus" type="button" aria-label={`Attach ${row.customer} transaction from ${localDateTime(row.date)}`}
        data-tooltip="Attach this transaction" data-sandbox-match={`${index}:${choice}`} dangerouslySetInnerHTML={{ __html: icon('paperclip') }} />
    </li>)}
  </ul>;
  if (item.sandboxChanges?.length) return <ul className="sandbox-results" aria-label="Sandbox changes">
    {item.sandboxChanges.map(({ before, after }) => {
      const row = after ?? before;
      return row && <li key={row.id}>
        <RowSummary row={row} />
        <span className="sandbox-status">{after ? 'Edited' : 'Deleted'}</span>
      </li>;
    })}
  </ul>;
  return <p className="sandbox-detail">Your sandbox has no changes yet.</p>;
}

const roots = new WeakMap<Element, Root>();
export function mountTransactionCards(controls: Element, item: TransactionCardsItem, index: number) {
  if (!item.sandboxPlan && !item.transactionChanges && !item.sandboxMatches && !item.sandboxChanges) return;
  const host = document.createElement('div');
  host.dataset.transactionCards = '';
  controls.prepend(host);
  const root = createRoot(host);
  roots.set(host, root);
  flushSync(() => root.render(<TransactionCards item={item} index={index} />));
}

export function unmountTransactionCards(container: Element) {
  for (const host of container.querySelectorAll('[data-transaction-cards]')) roots.get(host)?.unmount();
}
