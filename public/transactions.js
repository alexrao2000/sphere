import { api, byId, icon, money } from './ui.js';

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
  const text = document.createElement('div');
  mark.className = 'transaction-result-icon';
  mark.innerHTML = icon(entry.status === 'saved' ? 'check' : 'close');
  const title = document.createElement('strong');
  title.textContent = entry.status === 'saved' ? 'Transaction saved' : 'Form closed';
  text.append(title);
  if (entry.transaction) {
    const { customer, amountCents, currency, region, rep } = entry.transaction;
    const detail = document.createElement('p');
    detail.textContent = `${customer} · ${money(amountCents, currency, 2)} ${currency} · ${region} · ${rep}`;
    text.append(detail);
  }
  card.append(mark, text);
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
  const { customer, amount, currency, region, rep } = form.elements;
  const values = entry.values ?? {};
  customer.value = values.customer ?? '';
  amount.value = values.amount ?? '';
  container.replaceChildren(form);

  async function loadOptions() {
    error.hidden = true;
    try {
      const catalog = await getCatalog();
      setOptions(currency, catalog.currencies);
      setOptions(region, catalog.regions, 'Choose region');
      setOptions(rep, catalog.reps.map(person => person.name), 'Choose rep');
      currency.value = entry.values?.currency || 'USD';
      region.value = entry.values?.region || '';
      rep.value = entry.values?.rep || '';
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
    entry.values = Object.fromEntries(new FormData(form));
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
    save.textContent = 'Saving…';
    try {
      const { transaction } = await api('/api/transactions', { ...values, id: entry.attempt.id });
      settle('saved', transaction);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      for (const control of form.elements) control.disabled = false;
      save.textContent = 'Save transaction';
    }
  });
}
