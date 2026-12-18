import { createTRPCClient, httpLink, routerType } from '@trpc/client';
import type { inferRouterInputs } from '@trpc/server';
import { transactionAmountError, transactionAmountLength, transactionAmountPattern, type Transaction } from '../shared/money.ts';
import type { TransactionObservation } from '../server/sales.ts';
import type { TransactionRouter } from '../server/transaction-rpc.ts';
import { useId } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { money, requireElement } from './ui.ts';
import { Icon } from './icon.tsx';
import { createSearchableSelect } from './searchable-select.tsx';
import { transactionMetadata } from './transaction-metadata.ts';

export type SaleFields = Omit<inferRouterInputs<TransactionRouter>['transactions']['create'], 'id'>;
export type Status = 'saved' | 'cancelled' | 'moved' | 'undone';
export type Creation = { id: string; workspace: true; before: null; after: Transaction };
export type Draft = {
  values?: Partial<SaleFields>;
  attempt?: { id: string; payload: string };
  approvalId?: string;
  status?: Status;
  transaction?: Transaction;
};
export type SaveDraft = (sale: SaleFields & { id: string }) => Promise<{
  transaction: Transaction; observation?: TransactionObservation; change?: Creation;
}>;
const saving = new WeakSet<Draft>();
export const isTransactionSaving = (entry: Draft) => saving.has(entry);

const client = createTRPCClient({
  router: routerType<TransactionRouter>(),
  links: [httpLink({ url: '/api/trpc' })],
});

type Catalog = Awaited<ReturnType<typeof client.transactions.catalog.query>>;
let catalogRequest: Promise<Catalog> | null = null;
function getCatalog() {
  if (!catalogRequest) {
    catalogRequest = client.transactions.catalog.query().catch(error => {
      catalogRequest = null;
      throw error;
    });
  }
  return catalogRequest;
}

function setOptions(select: HTMLSelectElement, options: readonly string[], placeholder: string) {
  select.replaceChildren();
  if (placeholder) select.add(new Option(placeholder, ''));
  for (const value of options) select.add(new Option(value, value));
}

export function transactionObservation({ region, currency }: Transaction, { beforeCents, afterCents, sampleSize, updatedSampleSize, firstWorkspaceDeal }: TransactionObservation) {
  const average = `average for ${region} deals in ${currency}`;
  const value = (cents: number) => money(cents, currency, 2);
  if (firstWorkspaceDeal) {
    return `This is the first recorded sale. It sets the starting point for ${region} deals in ${currency} at ${value(afterCents)}.`;
  }
  if (beforeCents === null) {
    return `This is the first ${region} deal in ${currency}. It starts the average at ${value(afterCents)}.`;
  }
  if (sampleSize === 1) {
    return `The only previous ${region} deal in ${currency} was ${value(beforeCents)}. The average for the two deals is now ${value(afterCents)}.`;
  }
  if (beforeCents === afterCents) {
    return `The ${average} held at ${value(afterCents)} across the latest ${updatedSampleSize} deals.`;
  }
  const movement = afterCents > beforeCents ? 'raised' : 'lowered';
  return `This deal ${movement} the ${average} from ${value(beforeCents)} to ${value(afterCents)} across the latest ${updatedSampleSize} deals.`;
}

export function draftPayload(values?: Partial<SaleFields>) {
  return JSON.stringify({
    customer: values?.customer?.trim() ?? '', amount: values?.amount?.trim() ?? '',
    currency: values?.currency ?? 'USD', region: values?.region ?? '',
    rep: values?.rep ?? '', country: values?.country ?? '',
  });
}

const formTopic = 'the transaction form';
const transactionSelects = [
  { name: 'currency', label: 'Currency' },
  { name: 'region', label: 'Region' },
  { name: 'rep', label: 'Sales Rep' },
  { name: 'country', label: 'Country' },
] as const;
const roots = new WeakMap<HTMLElement, Root>();

function TransactionForm({ values }: { values: Partial<SaleFields> }) {
  const id = useId();
  return <form className="transaction-form" data-context-topic={formTopic} aria-label="New transaction">
    <h3 className="transaction-form-title" data-chat-topic={formTopic}>New Transaction</h3>
    <div className="form-fields">
      <label className="form-field wide">
        <span data-chat-topic={formTopic}>Client Name</span>
        <input className="ds-field" name="customer" required maxLength={80} placeholder="e.g. Northstar Labs" defaultValue={values.customer} />
      </label>
      <label className="form-field">
        <span data-chat-topic={formTopic}>Amount</span>
        <input className="ds-field" name="amount" required inputMode="decimal" maxLength={transactionAmountLength} pattern={transactionAmountPattern} title={transactionAmountError} placeholder="0.00" defaultValue={values.amount} />
      </label>
      {transactionSelects.map(({ name, label }) => {
        const optional = name === 'country';
        const field = `${id}-${name}`;
        return <div className={optional ? 'form-field wide' : 'form-field'} key={name}>
          <label htmlFor={field} data-chat-topic={formTopic}>{label}</label>
          <span className="select-field">
            <select className="ds-field" id={field} name={name} aria-label={label} required={!optional} disabled />
          </span>
        </div>;
      })}
    </div>
    <p className="form-error" role="alert" hidden />
    <div className="form-footer">
      <button type="button" className="button secondary ds-focus" data-cancel-transaction>Cancel</button>
      <button type="submit" className="button primary ds-focus" disabled>Save transaction</button>
    </div>
  </form>;
}

function TransactionStatus({ entry }: { entry: Draft }) {
  const saved = entry.status === 'saved';
  const undone = entry.status === 'undone';
  const title = saved ? 'Transaction Saved' : undone ? 'Transaction Undone' :
    entry.status === 'moved' ? 'Draft Moved Below' : 'Form Closed';
  return <div className="transaction-result">
    {(saved || undone) && <span className="transaction-result-icon"><Icon name={undone ? 'undo' : 'check'} /></span>}
    <strong>{title}</strong>
    {entry.transaction && <div className="transaction-metadata">
      {transactionMetadata(entry.transaction, { customer: true, conversion: true }).map(({ symbol, label, value }) =>
        <span className="transaction-metadata-item" key={label}>
          <Icon name={symbol} />
          <span className="visually-hidden">{label} </span>
          <span>{value}</span>
        </span>
      )}
    </div>}
  </div>;
}

export function unmountTransactionForms(container: ParentNode) {
  for (const mount of container.querySelectorAll<HTMLElement>('[data-transaction-form-root]')) {
    roots.get(mount)?.unmount();
    roots.delete(mount);
  }
}

export function mountTransaction(container: HTMLElement, entry: Draft, onChange: (status?: Status, observation?: string, change?: Creation) => void, saveDraft: SaveDraft) {
  const mount = document.createElement('div');
  mount.dataset.transactionFormRoot = '';
  container.replaceChildren(mount);
  const root = createRoot(mount);
  roots.set(mount, root);
  const showStatus = () => {
    if (roots.has(mount)) flushSync(() => root.render(<TransactionStatus entry={entry} />));
  };
  if (entry.status) {
    showStatus();
    return;
  }

  flushSync(() => root.render(<TransactionForm values={entry.values ?? {}} />));
  const form = requireElement<HTMLFormElement>('.transaction-form', mount);
  const error = form.querySelector<HTMLElement>('.form-error')!;
  const cancel = form.querySelector<HTMLButtonElement>('[data-cancel-transaction]')!;
  const save = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const customer = form.querySelector<HTMLInputElement>('[name=customer]')!;
  const amount = form.querySelector<HTMLInputElement>('[name=amount]')!;
  const currency = form.querySelector<HTMLSelectElement>('[name=currency]')!;
  const region = form.querySelector<HTMLSelectElement>('[name=region]')!;
  const rep = form.querySelector<HTMLSelectElement>('[name=rep]')!;
  const country = form.querySelector<HTMLSelectElement>('[name=country]')!;
  const selects = [currency, region, rep, country];
  const controls = [customer, amount, ...selects, cancel, save];
  const pickers = selects.map(select => createSearchableSelect(select));
  function syncPickers() { for (const sync of pickers) sync(); }

  async function loadOptions() {
    error.hidden = true;
    try {
      const catalog = await getCatalog();
      if (!roots.has(mount)) return;
      setOptions(currency, catalog.currencies, 'Choose currency');
      setOptions(region, catalog.regions, 'Choose region');
      setOptions(rep, catalog.reps.map(person => person.name), 'Choose rep');
      setOptions(country, catalog.countries, 'Choose country (optional)');
      currency.value = entry.values?.currency ?? 'USD';
      region.value = entry.values?.region || '';
      rep.value = entry.values?.rep || '';
      country.value = entry.values?.country || '';
      for (const select of selects) select.disabled = false;
      syncPickers();
      save.disabled = false;
    } catch {
      if (!roots.has(mount)) return;
      error.hidden = false;
      error.textContent = 'Couldn’t load the transaction fields. ';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'button text-button ds-focus';
      retry.textContent = 'Retry';
      retry.addEventListener('click', loadOptions);
      error.append(retry);
    }
  }
  void loadOptions();

  form.addEventListener('salesroom:transaction-draft', event => {
    for (const [name, value] of Object.entries((event as CustomEvent<Partial<SaleFields>>).detail)) {
      const field = form.elements.namedItem(name);
      if ((field instanceof HTMLInputElement || field instanceof HTMLSelectElement) && !field.disabled && typeof value === 'string') {
        field.value = value;
      }
    }
    syncPickers();
    error.hidden = true;
  });

  function settle(status: Status, transaction?: Transaction, observation?: TransactionObservation, change?: Creation) {
    entry.status = status;
    entry.transaction = transaction;
    delete entry.attempt;
    delete entry.approvalId;
    delete entry.values;
    showStatus();
    onChange(status, transaction && observation ? transactionObservation(transaction, observation) : undefined, change);
  }

  form.addEventListener('input', () => {
    entry.values = { ...entry.values, ...Object.fromEntries(new FormData(form)) };
    error.hidden = true;
    onChange();
  });
  cancel.addEventListener('click', () => settle('cancelled'));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || saving.has(entry)) return;
    const values: SaleFields = {
      customer: customer.value.trim(), amount: amount.value.trim(), currency: currency.value,
      region: region.value, rep: rep.value, country: country.value,
    };
    const payload = draftPayload(values);
    if (entry.attempt?.payload !== payload) entry.attempt = { id: crypto.randomUUID(), payload };
    onChange();
    error.hidden = true;
    for (const control of controls) control.disabled = true;
    form.setAttribute('aria-busy', 'true');
    syncPickers();
    save.textContent = 'Saving…';
    saving.add(entry);
    try {
      const { transaction, observation, change } = await saveDraft({ ...values, id: entry.attempt.id });
      settle('saved', transaction, observation, change);
    } catch (failure) {
      error.textContent = failure instanceof Error ? failure.message : 'The transaction could not be saved.';
      error.hidden = false;
      for (const control of controls) control.disabled = false;
      form.removeAttribute('aria-busy');
      syncPickers();
      save.textContent = 'Save transaction';
    } finally { saving.delete(entry); }
  });
}
