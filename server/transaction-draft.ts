import { currencies, customerName, parseCents, regions } from './sales.ts';
import { markets } from '../shared/markets.ts';
import { normalizeIntent } from '../shared/chat-conversation.ts';

import type { Currency } from '../shared/money.ts';
import type { StoredThread } from './chat-history.ts';

type DraftField = (typeof draftFields)[number];
export type TransactionDraft = Partial<Record<DraftField, string>>;
type DraftAlias = { field: string; alias: string; value: string };
type DraftCatalog = { customers: string[]; reps: { name: string }[] };
export type LocationProposal = { alias?: unknown; candidate?: unknown };
export type PendingLocation = { field?: 'region' | 'country'; alias: string; candidate?: string };
type LocationResolution = {
  standalone: boolean; country?: string; region?: string; pending?: PendingLocation;
  learned?: DraftAlias; remembered?: DraftAlias; question?: string;
};

export const transactionFormTool = 'open_transaction_form';
export const requestsDraftReview = (message: string) => /^(?:(?:can|could|would) you |please )?(?:(?:save|submit|record) (?:it|this|(?:the|this) (?:draft|transaction|deal))(?: for me)?|(?:show|reprint|bring back|reopen) (?:me )?(?:the |this )?(?:draft|form)(?: again)?)(?: please)?$/.test(normalizeIntent(message));
const draftFields = ['customer', 'amount', 'currency', 'region', 'rep', 'country'] as const;
export const draftSchema = {
  type: 'object', additionalProperties: false, required: draftFields,
  properties: Object.fromEntries(draftFields.map(field => [field, { type: ['string', 'null'] }])),
};
const saleWords = /\b(?:deal|sale|transaction)s?\b/;
export const locationClarificationSchema = {
  type: ['object', 'null'], additionalProperties: false, required: ['alias', 'candidate'],
  properties: { alias: { type: 'string' }, candidate: { type: ['string', 'null'] } },
};
const ambiguousCountries = new Map([['america', 'United States']]);
const exactCountries = new Map<string, string>([
  ...markets.map(({ name }) => [normalizeIntent(name), name] as const),
  ...['us', 'u s', 'usa', 'united states of america'].map(alias => [alias, 'United States'] as const),
]);
const countryDetail = /^(?:(?:it (?:s|is) )?(?:in|from) |(?:the )?country (?:is )?|(?:no )?i mean(?:t)? |no |yes |yeah |yep )?/;
const positiveConfirmation = /^(?:yes|yeah|yep|correct|right|that s right|exactly|yes please)(?: that s (?:it|right))?$/;
const negativeConfirmation = /^(?:no|nope|not that|not the us|not united states)$/;
const draftCountryMention = (text: string, alias: string) => text.replace(countryDetail, '') === alias ||
  ['in', 'from', 'country is', 'i mean', 'i meant'].some(cue => quoted(text, cue + ' ' + alias));
const displayAlias = (alias: string) => alias.replace(/^\p{Ll}/u, first => first.toUpperCase());

function countryQuestion(alias: string, candidate?: string) {
  if (!candidate) return `What country did you mean by “${displayAlias(alias)}”?`;
  const destination = candidate === 'United States' ? 'the United States' : candidate;
  return `By “${displayAlias(alias)},” do you mean ${destination}?`;
}

function regionClarificationQuestion(alias: string, candidate?: string) {
  return candidate
    ? `By “${displayAlias(alias)},” do you mean the ${candidate} sales territory?`
    : `Which Sphere sales territory should I use for “${displayAlias(alias)}” (${regions.join(', ')})?`;
}
const writeWords = /\b(?:add|create|log|record|enter|register|save|book)\b/;
const blockedWrite = /\b(?:dont|don t|do not|never|cancel|delete|remove|replace|edit|update)\b/;
const regionAliases = new Map([['east coast', 'East'], ['west coast', 'West']]);
const currencyWords: Record<string, Currency | undefined> = { '$': 'USD', '€': 'EUR', '£': 'GBP' };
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

const quoted = (text: string, name: string) => (' ' + normalizeIntent(text) + ' ').includes(' ' + normalizeIntent(name) + ' ');
const unique = <T extends string>(values: Array<T | undefined>) => {
  const distinct = [...new Set(values.filter((value): value is T => Boolean(value)))];
  return distinct.length === 1 ? distinct[0] : undefined;
};

export function requestsTransactionForm(message: string) {
  const text = normalizeIntent(message);
  if (blockedWrite.test(text) || /\badd up\b|\bto (?:the|that|this|my|our) (?:answer|report|analysis|table|comparison|chart|breakdown)\b/.test(text)) return false;
  if (/^(?:show (?:me )?(?:the )?|open (?:the )?)?(?:new transaction|transaction form)$/.test(text)) return true;
  return saleWords.test(text) && writeWords.test(text) &&
    !/^(?:(?:can|could|would) you |please )?(?:show|list|find|summarize|tell me|which|how many)\b/.test(text) &&
    !/^(?:please )?(?:how do i|how to|what do i need to)\b/.test(text);
}

function normalizeCurrency(value?: string) {
  const code = currencyWords[value ?? ''] ?? value?.toUpperCase();
  return currencies.find(currency => currency === code);
}

function dealPrice(message: string) {
  const amounts: string[] = [];
  const denominations: (Currency | undefined)[] = [];
  for (const [, prefix, leading, leadingScale, trailing, trailingScale, suffix, bare, bareScale] of message.matchAll(moneyPattern)) {
    const number = (leading ?? trailing ?? bare).replace(/\.$/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(number)) continue;
    const scale = (leadingScale ?? trailingScale ?? bareScale)?.toLowerCase();
    const amount = (Number(number.replaceAll(',', '')) * (scale === 'k' ? 1000 : scale === 'm' ? 1_000_000 : scale === 'b' ? 1_000_000_000 : 1)).toFixed(2);
    if (parseCents(amount)) amounts.push(amount);
    denominations.push(normalizeCurrency(prefix ?? suffix));
  }
  const currenciesInMessage = [...message.matchAll(/\b(?:USD|EUR|GBP|CAD)\b/gi)].map(match => match[0].toUpperCase());
  return {
    amount: unique(amounts),
    currency: unique(currenciesInMessage.length ? currenciesInMessage : denominations),
  };
}

function dealCustomer(message: string) {
  for (const pattern of customerPatterns) {
    const name = message.match(pattern)?.[1].trim();
    if (name && !/^(?:us|them|me|our|my|their|a customer|the customer|everyone)\b/i.test(name)) return name;
  }
}

function namedRep(message: string, reps: DraftCatalog['reps']) {
  const mention = message.match(/\b(?:sales rep(?:resentative)?(?: is)?|(?:closed|handled|sold|booked) by|rep)\s+([^,;.!?\n]+)/i)?.[1];
  const role = mention && normalizeIntent(mention).split(/\s+(?:in|for|on|from|at|with|and)\s+/)[0];
  if (!role) return undefined;
  const names = reps.map(rep => rep.name);
  const exact = names.find(name => normalizeIntent(name) === role);
  return exact ?? unique(names.filter(name => normalizeIntent(name).split(' ')[0] === role));
}

export function validTransactionDraft(draft: unknown): draft is TransactionDraft {
  return !!draft && typeof draft === 'object' && !Array.isArray(draft) &&
    Object.entries(draft).every(([key, value]) => draftFields.some(field => field === key) &&
      typeof value === 'string' && value.length <= 80);
}

export function activeTransactionDraft(thread: Pick<StoredThread, 'entries'> | null | undefined) {
  const entry = thread?.entries.findLast(item => item?.kind === 'tool' &&
    item.tool === transactionFormTool && !item.status);
  if (!entry) return undefined;
  return { currency: 'USD', ...(validTransactionDraft(entry.values) && entry.values) };
}

function draftCustomer(name: string | undefined, catalog: DraftCatalog) {
  if (!name) return undefined;
  const known = catalog.customers.find(customer => customer.toLowerCase() === name.toLowerCase());
  if (known) return known;
  return name === name.toLowerCase()
    ? name.replace(/(^|[\s-])(\p{Ll})/gu, (_, boundary, first) => boundary + first.toUpperCase())
    : name;
}

export function draftCountry(message: string, aliases: DraftAlias[], pending?: PendingLocation, proposal?: LocationProposal, opening = false): LocationResolution | null {
  const text = normalizeIntent(message);
  const detail = text.replace(countryDetail, '');
  const explicit = exactCountries.get(detail);
  if (pending && negativeConfirmation.test(text)) {
    return { standalone: true, pending: { alias: pending.alias }, question: countryQuestion(pending.alias) };
  }
  const confirmed = explicit ?? (positiveConfirmation.test(text) ? pending?.candidate : undefined);
  if (pending && confirmed) {
    const country = confirmed;
    return { standalone: true, country, learned: { field: 'country', alias: pending.alias, value: country } };
  }
  if (explicit && !opening) return { standalone: true, country: explicit };

  const learned = aliases.find(entry => entry.field === 'country' && exactCountries.get(normalizeIntent(entry.value)) === entry.value &&
    draftCountryMention(text, entry.alias));
  if (learned) return { standalone: detail === learned.alias, country: learned.value, remembered: learned };

  const known = [...ambiguousCountries].find(([alias]) => draftCountryMention(text, alias) ||
    (pending?.alias === alias && quoted(text, alias)));
  const proposedAlias = typeof proposal?.alias === 'string' && normalizeIntent(proposal.alias);
  const proposedCountry = typeof proposal?.candidate === 'string' && exactCountries.get(normalizeIntent(proposal.candidate));
  const fallback = proposedAlias && proposedAlias.length <= 60 && quoted(text, proposedAlias) &&
    !exactCountries.has(proposedAlias) && proposedCountry ? [proposedAlias, proposedCountry] : null;
  const match = known ?? fallback;
  if (!match) return null;
  const [alias, candidate] = match;
  return {
    standalone: detail === alias,
    pending: { alias, candidate },
    question: countryQuestion(alias, candidate),
  };
}

export function draftRegion(message: string, aliases: DraftAlias[], pending?: PendingLocation, proposal?: LocationProposal): LocationResolution | null {
  const text = normalizeIntent(message);
  const detail = text.replace(/^(?:(?:no )?(?:i mean(?:t)? |use )|no |(?:the )?(?:sales )?(?:region|territory) (?:is )?)/, '')
    .replace(/ (?:sales )?(?:region|territory)$/, '');
  const canonical = (value: string) => regions.find(region => normalizeIntent(region) === value);
  const explicit = canonical(detail);
  const confirmed = explicit ?? (positiveConfirmation.test(text) ? pending?.candidate : undefined);
  if (pending && confirmed) {
    const region = confirmed;
    return { standalone: true, region, learned: { field: 'region', alias: pending.alias, value: region } };
  }
  const learned = aliases.find(entry => entry.field === 'region' && entry.alias === detail && regions.some(region => region === entry.value));
  if (learned) return { standalone: true, region: learned.value, remembered: learned };

  if (pending && negativeConfirmation.test(text)) {
    return { standalone: true, pending: { field: 'region', alias: pending.alias }, question: regionClarificationQuestion(pending.alias) };
  }
  const alias = typeof proposal?.alias === 'string' && normalizeIntent(proposal.alias);
  const candidate = typeof proposal?.candidate === 'string' ? canonical(normalizeIntent(proposal.candidate)) : undefined;
  if (!alias || alias.length > 60 || !quoted(text, alias) || canonical(alias) || exactCountries.has(alias) ||
      positiveConfirmation.test(alias) || negativeConfirmation.test(alias) || (!candidate && proposal?.candidate !== null)) return null;
  return { standalone: detail === alias, pending: { field: 'region', alias, candidate },
    question: regionClarificationQuestion(alias, candidate) };
}

export function draftQuestion(values: TransactionDraft, opening = false) {
  const amount = parseCents(values.amount);
  const next = [
    !values.customer && 'Who is the client?',
    !amount && !values.currency && 'What was the amount and currency?',
    !amount && 'What was the amount?',
    !values.currency && 'Which currency was it in?',
    !values.region && 'Which region should I use?',
    !values.rep && 'Who was the sales rep?',
  ].find(Boolean);
  if (typeof next !== 'string') return 'The draft is ready. Review the details and select Save transaction when you’re ready.';
  return opening ? `${next} You can tell me here or fill in the form below.` : next;
}

export function presentTransactionDraft(draft: TransactionDraft) {
  return {
    kind: 'note', presentDraft: true, message: draftQuestion(draft),
    trace: { route: 'Transaction draft', reason: 'Brought the draft and its save control into view for approval.' },
  };
}

export function transactionDraftHelp(draft: TransactionDraft, pending?: PendingLocation) {
  const clarification = pending?.field === 'region' ? regionClarificationQuestion : countryQuestion;
  const next = pending ? clarification(pending.alias, pending.candidate) : draftQuestion(draft);
  const guidance = 'The transaction form is open. You can give me the details here or enter them in the form.';
  return {
    kind: 'note', message: `${guidance} ${next}`,
    trace: { route: 'Transaction draft', reason: 'Used the open form to explain the next step.' },
  };
}

export function reviewTransactionDraft(
  message: string, current: TransactionDraft, input: unknown, catalog: DraftCatalog,
  question?: string, location?: LocationResolution | null, guidance = false,
) {
  const proposal: Partial<Record<DraftField, unknown>> = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const name = typeof proposal?.customer === 'string' ? proposal.customer.trim() : '';
  const customer = customerName(name) && quoted(message, name) ? draftCustomer(name, catalog) : undefined;
  const amount = typeof proposal.amount === 'string' && parseCents(proposal.amount) ? proposal.amount : undefined;
  const currency = normalizeCurrency(typeof proposal?.currency === 'string' ? proposal.currency : '');
  const region = location?.region ?? regions.find(value => value === proposal?.region);
  const rep = catalog.reps.find(({ name }) => name === proposal?.rep)?.name;
  const country = location?.country ?? markets.find(({ name }) => name === proposal?.country)?.name;
  const validated = { customer, amount, currency, region, rep, country };
  const values = Object.fromEntries(Object.entries(validated)
    .filter(([key, value]) => value !== undefined && current[key as DraftField] !== value));
  const pendingField = location?.pending && (location.pending.field ?? 'country');
  if (pendingField) delete values[pendingField];
  const rememberedField = location?.remembered?.field;
  const acknowledgment = [
    values.customer && `Got it. The client is ${values.customer}.`,
    values.region && rememberedField !== 'region' && `I set the sales territory to ${region}.`,
    location?.learned && `I’ll remember that “${displayAlias(location.learned.alias)}” means ${location.learned.value}.`,
    location?.remembered && `I used your saved meaning for “${displayAlias(location.remembered.alias)}” and set the ${rememberedField === 'region' ? 'sales territory' : 'country'} to ${location.remembered.value}.`,
    location?.country && !location.learned && !location.remembered && `I set the country to ${country}.`,
  ].filter(Boolean);
  const merged = { ...current, ...values };
  const next = draftQuestion(merged);
  const specificQuestion = question?.endsWith('?') &&
    ![draftQuestion(current), next].some(defaultQuestion => normalizeIntent(question) === normalizeIntent(defaultQuestion));
  const issues = Object.entries(proposal)
    .filter(([field, value]) => value != null && !validated[field as DraftField])
    .map(([field]) => `The proposed "${field}" value did not match the available field values or was not grounded in the request.`);
  if (!location?.pending && !location?.country && !guidance && !Object.values(validated).some(Boolean) && !specificQuestion) {
    issues.push('No field update was supported and the response did not address the detail the user supplied.');
  }
  const regionQuestion = location?.country && !merged.region && next === 'Which region should I use?'
    ? 'Which sales territory handled the deal? Sphere uses West, East, Central, and International.' : null;
  const fragment = message.trim().replace(/\s+/g, ' ').slice(0, 90);
  const unresolved = next === 'Which region should I use?'
    ? `I couldn’t match “${fragment}” to a sales territory. Does it belong to West, East, Central, or International?`
    : `I couldn’t apply “${fragment}” to the draft. ${next}`;
  const nothingApplied = !Object.keys(values).length;
  const prompt = location?.question || regionQuestion || (specificQuestion ? question : issues.length && nothingApplied ? unresolved : next);
  const reply = {
    kind: 'note', draftUpdate: values, message: [...acknowledgment, prompt].join(' '),
    ...(location?.learned && { learned: location.learned }),
    ...(pendingField && { reasonCode: `draft_${pendingField}_confirmation` }),
    trace: { route: 'Transaction draft', reason: pendingField
      ? 'The location needs confirmation before it can be used in the draft.'
      : 'Asked for missing details or applied stated changes to the open draft for review.' },
  };
  return { reply, issues };
}

export function transactionFormReply(
  message: string, catalog: DraftCatalog, proposal?: Partial<Record<DraftField, unknown>>, location?: LocationResolution | null,
) {
  const text = normalizeIntent(message);
  const region = unique([
    ...[...regionAliases].filter(([alias]) => quoted(text, alias)).map(([, value]) => value),
    ...regions.filter(value => ['in', 'in the', 'on the', 'region', 'territory'].some(cue => quoted(text, cue + ' ' + value))),
  ]);
  const country = location?.country ?? unique(markets.map(market => market.name).filter(value =>
    ['in', 'in the', 'from', 'from the', 'country', 'country is'].some(cue => quoted(text, cue + ' ' + value))));
  const modelCustomer = customerName(proposal?.customer);
  const customer = draftCustomer(dealCustomer(message) ??
    (modelCustomer && quoted(message, modelCustomer) ? modelCustomer : undefined), catalog);
  const modelRep = catalog.reps.find(({ name }) => name === proposal?.rep && quoted(message, name))?.name;
  const rep = namedRep(message, catalog.reps) ?? modelRep;
  const price = dealPrice(message);
  const values = Object.fromEntries(Object.entries({ customer, ...price, region, rep, country }).filter(([, value]) => value));
  return {
    kind: 'tool', tool: transactionFormTool,
    message: 'Review the transaction before saving.',
    values: { currency: '', ...values }, draftPrompt: location?.question ?? draftQuestion(values, true),
  };
}
