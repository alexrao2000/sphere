import { currencies, parseCents, regions } from './sales.js';
import { markets } from '../shared/markets.js';
import { normalizeIntent } from '../shared/chat-conversation.js';

export const transactionFormTool = 'open_transaction_form';
const saleWords = /\b(?:deal|sale|transaction)s?\b/;
const writeWords = /\b(?:add|create|log|record|enter|register|save|book)\b/;
const blockedWrite = /\b(?:dont|don t|do not|never|cancel|delete|remove|replace|edit|update)\b/;
const regionAliases = new Map([['east coast', 'East'], ['west coast', 'West']]);
const currencyWords = { '$': 'USD', '€': 'EUR', '£': 'GBP' };
const numberPattern = '(\\d[\\d,.]*)([kmb])?';
const currencyPattern = '(USD|EUR|GBP|CAD|[$€£])';
const moneyPattern = new RegExp(
  '(?:' + currencyPattern + '\\s*' + numberPattern +
  '|' + numberPattern + '\\s*' + currencyPattern + '(?![a-z])' +
  '|\\b(?:amount\\s*(?:is|:)?|worth|for)\\s+' + numberPattern + ')', 'gi',
);
const customerEnd = /(?=\s+(?:worth|for|in|on|at|by|closed by|handled by|with rep)\b|[.,;!?]|\n|$)/;
const customerPatterns = [
  /(?:^|[.!?]\s*)([\p{L}][^,;.!?\n]{0,79}?)\s+(?:just\s+)?(?:struck|signed|closed|made)\s+(?:a|the)\s+deal\s+with us\b/iu,
  new RegExp('\\b(?:deal|sale|transaction)\\s+(?:with|for)\\s+([\\p{L}][^,;!?\\n]{0,79}?)' + customerEnd.source, 'iu'),
  new RegExp('\\b(?:customer(?: name)?|account)\\s*(?::| named | is )\\s*([\\p{L}][^,;!?\\n]{0,79}?)' + customerEnd.source, 'iu'),
];

const quoted = (text, name) => (' ' + normalizeIntent(text) + ' ').includes(' ' + normalizeIntent(name) + ' ');
const unique = values => {
  const distinct = [...new Set(values.filter(Boolean))];
  return distinct.length === 1 ? distinct[0] : undefined;
};

export function requestsTransactionForm(message) {
  const text = normalizeIntent(message);
  if (blockedWrite.test(text) || /\badd up\b/.test(text)) return false;
  if (/^(?:show (?:me )?(?:the )?|open (?:the )?)?(?:new transaction|transaction form)$/.test(text)) return true;
  return saleWords.test(text) && writeWords.test(text) &&
    !/^(?:(?:can|could|would) you |please )?(?:show|list|find|summarize|tell me|which|how many)\b/.test(text) &&
    !/^(?:please )?(?:how do i|how to|what do i need to)\b/.test(text);
}

function normalizeCurrency(value) {
  const code = currencyWords[value] ?? value?.toUpperCase();
  return currencies.includes(code) ? code : undefined;
}

function dealPrice(message) {
  const amounts = [], denominations = [];
  for (const [, prefix, leading, leadingScale, trailing, trailingScale, suffix, bare, bareScale] of message.matchAll(moneyPattern)) {
    const number = (leading ?? trailing ?? bare).replace(/\.$/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(number)) continue;
    const scale = (leadingScale ?? trailingScale ?? bareScale)?.toLowerCase();
    const amount = (Number(number.replaceAll(',', '')) * ({ k: 1000, m: 1_000_000, b: 1_000_000_000 }[scale] ?? 1)).toFixed(2);
    if (parseCents(amount)) amounts.push(amount);
    denominations.push(normalizeCurrency(prefix ?? suffix));
  }
  const currenciesInMessage = [...message.matchAll(/\b(?:USD|EUR|GBP|CAD)\b/gi)].map(match => match[0].toUpperCase());
  return {
    amount: unique(amounts),
    currency: unique(currenciesInMessage.length ? currenciesInMessage : denominations),
  };
}

function dealCustomer(message) {
  for (const pattern of customerPatterns) {
    const name = message.match(pattern)?.[1].trim();
    if (name && !/^(?:us|them|me|our|my|their|a customer|the customer|everyone)\b/i.test(name)) return name;
  }
}

function namedRep(message, reps) {
  const mention = message.match(/\b(?:sales rep(?:resentative)?(?: is)?|(?:closed|handled|sold|booked) by|rep)\s+([^,;.!?\n]+)/i)?.[1];
  const role = mention && normalizeIntent(mention).split(/\s+(?:in|for|on|from|at|with|and)\s+/)[0];
  if (!role) return undefined;
  const names = reps.map(rep => rep.name);
  const exact = names.find(name => normalizeIntent(name) === role);
  return exact ?? unique(names.filter(name => normalizeIntent(name).split(' ')[0] === role));
}

export function transactionFormReply(message, catalog, proposal) {
  const text = normalizeIntent(message);
  const region = unique([
    ...[...regionAliases].filter(([alias]) => quoted(text, alias)).map(([, value]) => value),
    ...regions.filter(value => ['in', 'in the', 'on the', 'region', 'territory'].some(cue => quoted(text, cue + ' ' + value))),
  ]);
  const country = unique(markets.map(market => market.name).filter(value =>
    ['in', 'in the', 'from', 'from the', 'country', 'country is'].some(cue => quoted(text, cue + ' ' + value))));
  const modelCustomer = typeof proposal?.customer === 'string' ? proposal.customer.trim() : '';
  const customer = dealCustomer(message) ??
    (modelCustomer && modelCustomer.length <= 80 && !/[\u0000-\u001f\u007f]/.test(modelCustomer) &&
      quoted(message, modelCustomer) ? modelCustomer : undefined);
  const modelRep = catalog.reps.find(({ name }) => name === proposal?.rep && quoted(message, name))?.name;
  const rep = namedRep(message, catalog.reps) ?? modelRep;
  const price = dealPrice(message);
  const values = Object.fromEntries(Object.entries({ customer, ...price, region, rep, country }).filter(([, value]) => value));
  return {
    kind: 'tool', tool: transactionFormTool,
    message: 'Review the transaction before saving.',
    values: { currency: '', ...values },
  };
}
