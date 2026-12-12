import { api, byId, icon, money } from './ui.js';
import { createSearchableSelect } from './searchable-select.js';

let catalogRequest = null;
function getCatalog() {
  if (!catalogRequest) {
    catalogRequest = api('/api/catalog').catch(error => {
      catalogRequest = null;
      throw error;
    });
  }
  return catalogRequest;
}

function setOptions(select, options, placeholder) {
  select.replaceChildren();
  if (placeholder) select.add(new Option(placeholder, ''));
  for (const value of options) select.add(new Option(value, value));
}

function statusCard(container, entry) {
  const card = document.createElement('div');
  card.className = 'transaction-result';
  const mark = document.createElement('span');
  mark.className = 'transaction-result-icon';
  mark.innerHTML = icon(entry.status === 'saved' ? 'check' : 'close');
  const title = document.createElement('strong');
  title.textContent = entry.status === 'saved' ? 'Transaction saved' : 'Form closed';
  card.append(mark, title);
  if (entry.transaction) {
    const { customer, amountCents, currency, region, rep, country } = entry.transaction;
    const detail = document.createElement('p');
    detail.textContent = [customer, `${money(amountCents, currency, 2)} ${currency}`, region, country, rep].filter(Boolean).join(' · ');
    card.append(detail);
  }
  container.replaceChildren(card);
}

export function mountTransaction(container, entry, onChange) {
  if (entry.status === 'saved' || entry.status === 'cancelled') {
    statusCard(container, entry);
    return;
  }

  const form = byId('transaction-template').content.firstElementChild.cloneNode(true);
  const error = form.querySelector('.form-error');
  const cancel = form.querySelector('[data-cancel-transaction]');
  const save = form.querySelector('button[type=submit]');
  const { customer, amount, currency, region, rep, country } = form.elements;
  const values = entry.values ?? {};
  customer.value = values.customer ?? '';
  amount.value = values.amount ?? '';
  container.replaceChildren(form);
  const selects = [currency, region, rep, country];
  for (const select of selects) select.disabled = true;
  const pickers = selects.map(createSearchableSelect);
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
  loadOptions();

  function settle(status, transaction) {
    entry.status = status;
    entry.transaction = transaction;
    delete entry.attempt;
    delete entry.values;
    statusCard(container, entry);
    onChange(status);
  }

  form.addEventListener('input', () => {
    entry.values = { ...entry.values, ...Object.fromEntries(new FormData(form)) };
    error.hidden = true;
    onChange();
  });
  cancel.addEventListener('click', () => settle('cancelled'));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled) return;
    const values = Object.fromEntries(new FormData(form));
    values.customer = values.customer.trim();
    values.amount = values.amount.trim();
    const payload = JSON.stringify(values);
    if (entry.attempt?.payload !== payload) entry.attempt = { id: crypto.randomUUID(), payload };
    onChange();
    error.hidden = true;
    for (const control of form.elements) control.disabled = true;
    syncPickers();
    save.textContent = 'Saving…';
    try {
      const { transaction } = await api('/api/transactions', { ...values, id: entry.attempt.id });
      settle('saved', transaction);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      for (const control of form.elements) control.disabled = false;
      syncPickers();
      save.textContent = 'Save transaction';
    }
  });
}
