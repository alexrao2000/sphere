import { randomUUID } from 'node:crypto';
import { normalizeIntent as normalize, sandboxMutation, savedTransactionReference } from '../shared/chat-conversation.ts';
import { markets } from '../shared/markets.ts';
import { currencies, parseCents, regions } from './sales.ts';
import { dayMs, isoDay } from '../shared/dates.ts';
import { namedDateFilter } from './sales-dates.ts';

import { demoQuote, recordConversion, recordedQuote, type Transaction } from '../shared/money.ts';
import type { ExchangeRates } from './exchange-rates.ts';
import { RequestError } from './request-error.ts';
import type { openStore } from './store.ts';

type Store = Pick<ReturnType<typeof openStore>, 'catalog' | 'transactionChanges' | 'sandboxChanges' | 'workspaceSales' |
  'sandboxSales' | 'proposeSandboxChange' | 'undoTransactionChange' | 'settleSandboxChange'>;
type EditableField = 'customer' | 'amountCents' | 'currency' | 'region' | 'rep' | 'country';
type Entry = { row: Transaction; revision: string | null };

const fields: Record<string, EditableField> = {
  amount: 'amountCents', 'deal amount': 'amountCents', 'client name': 'customer', 'customer name': 'customer',
  client: 'customer', customer: 'customer', currency: 'currency', region: 'region', territory: 'region',
  'sales rep': 'rep', 'sales representative': 'rep', rep: 'rep', country: 'country',
};
const fieldNames = Object.keys(fields).sort((a, b) => b.length - a.length).join('|');
const leadingField = new RegExp(`^(?:the )?(${fieldNames}) (?:on|for|of) (.+)$`, 'i');
const trailingField = new RegExp(`^(.*?)\\s*(?:[:,]|[’']s|\\s)\\s*(${fieldNames})$`, 'i');
const bareField = new RegExp(`^(?:the )?(${fieldNames})$`, 'i');
const bulk = /^(?:all|every|multiple)\b.*\b(?:deals?|sales?|transactions?|records?)\b|\b(?:all|every|multiple)\s+(?:(?:sandbox|recorded|single|the)\s+)*(?:deals?|sales?|transactions?|records?)\b|\b(?:tables?|databases?)\b/i;
const note = (message: string) => ({ kind: 'note', message });

function parseEdit(text: string, attached: number) {
  const change = /^(.+?)(?:\s+to\s+|\s*=\s*)(.+)$/i.exec(text);
  if (!change) return null;
  const [, subject, value] = change;
  const leading = subject.match(leadingField);
  if (leading) return { field: fields[leading[1].toLowerCase()], target: leading[2], value };
  const bare = attached && subject.match(bareField);
  if (bare) return { field: fields[bare[1].toLowerCase()], target: '', value };
  const trailing = subject.match(trailingField);
  if (trailing) return { field: fields[trailing[2].toLowerCase()], target: trailing[1], value };
  return null;
}

async function resolveValue(field: EditableField, value: string, store: Store, row: Transaction) {
  const clean = value.trim().replace(/\?$/, '').trim();
  if (field === 'customer') {
    const name = /^(?:"([^"]+)"|“([^”]+)”)$/.exec(clean)?.slice(1).find(Boolean) ?? clean;
    return name.length > 0 && name.length <= 80 && !/[\u0000-\u001f\u007f]/.test(name) ? name : undefined;
  }
  if (field === 'amountCents') {
    const prefix = /^(USD|EUR|GBP|CAD|[$€£])\s*/i.exec(clean);
    const symbols: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP' };
    const currency = prefix && (symbols[prefix[1]] ?? prefix[1].toUpperCase());
    const amount = clean.slice(prefix?.[0].length ?? 0).replace(/\.$/, '');
    if ((currency && currency !== row.currency) || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(amount)) return undefined;
    return parseCents(amount.replaceAll(',', ''));
  }
  const choices = {
    currency: () => currencies, region: () => regions, rep: async () => (await store.catalog()).reps.map(rep => rep.name),
    country: () => markets.map(market => market.name),
  };
  return (await choices[field]()).find(choice => normalize(choice) === normalize(clean));
}

function findMatches(rows: Entry[], target: string, attached: string | undefined, now: Date) {
  let selector = target.trim().replace(/^(?:(?:the|a) )?(?:sandbox )?/i, '');
  const latest = /^(?:latest|most recent)\b/i.test(selector);
  selector = selector.replace(/^(?:latest|most recent)\s*/i, '');
  const date = /\s+(?:on|from|dated)\s+(\d{4}-\d{2}-\d{2}|[a-z]{3,9}\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?)\s*[.!?]?$/i.exec(selector);
  let window: { from?: string; until?: string } | null | undefined;
  if (date) {
    selector = selector.slice(0, date.index);
    const day = date[1];
    if (/^\d/.test(day)) {
      const time = Date.parse(day);
      if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day) return [];
      window = { from: day, until: isoDay(time + dayMs) };
    } else window = namedDateFilter(day, now);
    if (!window) return [];
  }
  const name = normalize(selector)
    .replace(/^(?:the )?(?:(?:attached|this|that) )?(?:deal|sale|transaction)(?: (?:for|from|with))?\b\s*/, '')
    .replace(/\s+(?:deal|sale|transaction)$/, '');
  if (!name && !attached && !latest) return [];
  const eligible = rows.filter(({ row }) => (!attached || row.id === attached) &&
    (!window || ((!window.from || row.date >= window.from) && (!window.until || row.date < window.until))));
  const exact = eligible.filter(({ row }) => normalize(row.id) === name || normalize(row.customer) === name);
  const matches = exact.length || !name ? (name ? exact : eligible)
    : eligible.filter(({ row }) => ` ${normalize(row.customer)} `.includes(` ${name} `));
  return latest ? matches.slice(0, 1) : matches;
}

export function createSandbox(store: Store, clock: () => Date, exchangeRates: ExchangeRates = async (currency, at) => demoQuote(currency, at)) {
  return {
    async propose(scope: string, conversation: string, message: string, transactionIds: string[], draftOpen = false) {
      const text = normalize(message);
      if (/^(?:show|list|view)(?: me)? (?:my |the )?(?:recorded )?transaction (?:changes|history)$/.test(text) ||
          /^(?:(?:show|tell) me )?(?:what|which) (?:changes |transactions )?can i undo$/.test(text)) {
        return { kind: 'note', message: 'Transaction change history', transactionChanges: await store.transactionChanges(scope) };
      }
      if (/^(?:(?:please|can you|could you|would you) )?(?:undo|reverse) (?:my |the )?(?:last|latest|most recent) (?:transaction )?(?:change|edit|deletion|creation)$/.test(text)) {
        const [latest] = (await store.transactionChanges(scope)).filter(change => change.canUndo &&
          (!text.endsWith(' edit') || (change.before && change.after)) &&
          (!text.endsWith(' deletion') || !change.after) && (!text.endsWith(' creation') || !change.before));
        if (!latest) return note('There are no matching transaction changes you can undo.');
        return { kind: 'note', message: 'Review what this undo will reverse.', sandboxPlan: { ...latest, status: 'review_undo' } };
      }
      if (/^(?:show|list|view)(?: me)? (?:my |the )?sandbox (?:changes|transactions)[.!?]*$/i.test(message)) {
        return { kind: 'note', message: 'Sandbox changes', sandboxChanges: await store.sandboxChanges(scope) };
      }
      const request = sandboxMutation(message);
      if (!request || bulk.test(request.target)) return null;
      const workspace = !/\bsandbox (?:deals?|sales?|transactions?|records?)\b|\bin (?:my |the )?sandbox\s*[.!?]*$/i.test(request.target);
      const targetText = request.target.replace(/\s+in (?:my |the )?sandbox\s*[.!?]*$/i, '');
      if (draftOpen && !transactionIds.length && !savedTransactionReference.test(request.target)) return null;
      if (!transactionIds.length && !/\b(?:sandbox|deals?|transactions?|sales?|amount|currency|client name|customer name|sales rep)\b/i.test(request.target)) return null;
      if (transactionIds.length > 1) return note('Attach one transaction for a change.');
      const deleting = /^(?:delete|remove)$/i.test(request.verb);
      const edit = deleting ? null : parseEdit(targetText, transactionIds.length);
      if (!deleting && !edit) return note('Which field should I change? Try “Change the amount on the latest deal for Beacon West to $850.”');
      const target = edit?.target ?? targetText;
      const matches = findMatches(workspace ? await store.workspaceSales() : await store.sandboxSales(scope), target, transactionIds[0], clock());
      if (!matches.length) return note('I couldn’t match that transaction. Give me the client and date, or attach its row from Transactions.');
      if (matches.length > 1) return {
        kind: 'note',
        message: `I found ${matches.length} matching transactions. Give me a date, say “latest,” or attach a specific row.`,
        sandboxMatches: matches.slice(0, 4).map(({ row }) => row),
      };
      const [{ row, revision }] = matches;
      const value = edit ? await resolveValue(edit.field, edit.value, store, row) : null;
      if (edit && !value) return note(edit.field === 'amountCents'
        ? `Enter a positive amount in ${row.currency}. You can change the currency in a separate plan.`
        : 'That value doesn’t fit the field. Use an allowed option or a client name of up to 80 characters.');
      if (edit && row[edit.field] === value) return note('That transaction already has that value.');
      let after = edit ? { ...row, [edit.field]: value } : null;
      if (after && (edit?.field === 'amountCents' || edit?.field === 'currency')) {
        try {
          const quote = after.currency === row.currency ? recordedQuote(row) : await exchangeRates(after.currency, row.date);
          after = recordConversion(after, quote);
        } catch (error) {
          if (error instanceof RequestError) return note(error.message);
          throw error;
        }
      }
      const plan = await store.proposeSandboxChange(scope, conversation, {
        id: randomUUID(), before: row, after, revision, workspace,
      });
      return { kind: 'note', message: deleting ? 'Review the deletion.' : 'Review the edit.', sandboxPlan: plan };
    },
    settle: (scope: string, conversation: string, id: string, decision: 'approve' | 'cancel' | 'undo') => decision === 'undo'
      ? store.undoTransactionChange(scope, id, clock())
      : store.settleSandboxChange(scope, conversation, id, decision === 'approve', clock()),
  };
}
