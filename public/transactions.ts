import { createTRPCClient, httpLink, routerType } from '@trpc/client';
import type { inferRouterInputs } from '@trpc/server';
import type { Transaction } from '../shared/money.ts';
import type { TransactionObservation } from '../server/sales.ts';
import type { TransactionRouter } from '../server/transaction-rpc.ts';
import { icon, money } from './ui.js';
import { createSearchableSelect } from './searchable-select.js';
import { mountTransactionMetadata } from './transaction-metadata.ts';

type SaleFields = Omit<inferRouterInputs<TransactionRouter>['transactions']['create'], 'id'>;
type Status = 'saved' | 'cancelled' | 'moved' | 'undone';
type Creation = { id: string; workspace: true; before: null; after: Transaction };
type Draft = {
  values?: Partial<SaleFields>;
  attempt?: { id: string; payload: string };
  approvalId?: string;
  status?: Status;
  transaction?: Transaction;
};
type SaveDraft = (sale: SaleFields & { id: string }) => Promise<{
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

function statusCard(container: HTMLElement, entry: Draft) {
  const card = document.createElement('div');
  card.className = 'transaction-result';
  const saved = entry.status === 'saved';
  const undone = entry.status === 'undone';
  if (saved || undone) {
    const mark = document.createElement('span');
    mark.className = 'transaction-result-icon';
    mark.innerHTML = icon(undone ? 'undo' : 'check');
    card.append(mark);
  }
  const title = document.createElement('strong');
  title.textContent = saved ? 'Transaction Saved' : undone ? 'Transaction Undone' :
    entry.status === 'moved' ? 'Draft Moved Below' : 'Form Closed';
  card.append(title);
  if (entry.transaction) mountTransactionMetadata(card, entry.transaction);
  container.replaceChildren(card);
}

export function mountTransaction(container: HTMLElement, entry: Draft, onChange: (status?: Status, observation?: string, change?: Creation) => void, saveDraft: SaveDraft) {
  if (entry.status) {
    statusCard(container, entry);
    return;
  }

  const template = document.querySelector<HTMLTemplateElement>('#transaction-template');
  const form = template?.content.firstElementChild?.cloneNode(true);
  if (!(form instanceof HTMLFormElement)) throw new Error('Missing transaction form template.');
  const error = form.querySelector<HTMLElement>('.form-error')!;
  const cancel = form.querySelector<HTMLButtonElement>('[data-cancel-transaction]')!;
  const save = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const customer = form.querySelector<HTMLInputElement>('[name=customer]')!;
  const amount = form.querySelector<HTMLInputElement>('[name=amount]')!;
  const currency = form.querySelector<HTMLSelectElement>('[name=currency]')!;
  const region = form.querySelector<HTMLSelectElement>('[name=region]')!;
  const rep = form.querySelector<HTMLSelectElement>('[name=rep]')!;
  const country = form.querySelector<HTMLSelectElement>('[name=country]')!;
  const values = entry.values ?? {};
  customer.value = values.customer ?? '';
  amount.value = values.amount ?? '';
  container.replaceChildren(form);
  const selects = [currency, region, rep, country];
  const controls = [customer, amount, ...selects, cancel, save];
  for (const select of selects) select.disabled = true;
  const pickers = selects.map(select => createSearchableSelect(select));
  function syncPickers() { for (const sync of pickers) sync(); }

  async function loadOptions() {
    error.hidden = true;
    try {
      const catalog = await getCatalog();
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
    statusCard(container, entry);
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
