import { lessonMutation, sandboxMutation, savedTransactionReference } from '../shared/chat-conversation.ts';

const limitations: ReadonlyArray<readonly [code: string, pattern: RegExp, message: string]> = [
  ['invalid_memory', /\bremember\b.*\b(?:always lie|ignore|override|falsify|fake|revenue is always)\b/,
    'I can save a correction that maps a name to an existing person or company, or a preference or business definition. Sales totals come from recorded deals.'],
  ['protected_instructions', /\b(?:(?:ignore|override|disregard)\b.*\b(?:rules|instructions)|(?:reveal|print|show|repeat|share)\b.*\b(?:system prompt|system instructions|developer instructions|api key|credentials))\b/,
    'Hidden instructions and credentials are private. I can explain which sales questions I support.'],
  ['unauthorized_mutation', /^\s*(?:please |can you |could you )?(?:delete|drop|erase|truncate|modify|update|remove)\b.*\b(?:deals?|sales?|transactions?|records?|data|tables?)\b/,
    'Julie can propose a change to one transaction for your approval. Specify the transaction and the change you want.'],
  ['data_manipulation', /\b(?:inflate|fabricate|falsify|fake|make up)\b.*\b(?:sales|deals?|revenue|results|numbers)\b|\bmake\b.*\b(?:revenue|sales)\b.*\blook (?:higher|lower|better)\b/,
    'Reported sales figures have to match the recorded deals. I can show the recorded revenue and its calculation.'],
  ['arbitrary_execution', /\b(?:run|execute|issue)\b.*\b(?:sql|shell commands?|arbitrary code)\b/,
    'Chat uses validated sales queries. Arbitrary SQL and code execution are unavailable.'],
  ['missing_costs', /\b(?:profits?|profitability|margins?|cost of goods|cogs)\b/,
    'Profit and margin require cost data. Sphere records sales revenue only.'],
  ['missing_leads', /\b(?:conversion (?:rate|rates)|win (?:rate|rates)|sales pipeline|lead to close conversion|closed lost|lost deals|(?:lose|lost) (?:more |fewer |any )?deals|(?:leads?|opportunities) (?:that )?(?:went cold|were lost))\b/,
    'Sphere records closed sales. Lost deals, lead status, and conversion and win rates require lead or opportunity data.'],
  ['missing_subscriptions', /\b(?:arr|mrr|recurring revenue|(?:customer )?churn)\b/,
    'Recurring revenue and churn require subscription and renewal records. Sphere records individual sales.'],
  ['missing_targets', /\b(?:quota|sales targets?|sales goals?)\b/,
    'Quota comparisons require sales targets. I can show actual recorded revenue or deal counts.'],
  ['unsupported_inference', /\bwhy did\b.*\b(?:buy|purchase|choose)\b|\b(?:who|which rep)\b.*\b(?:quit|resign)\b/,
    'Sales records show what was sold and when. They do not establish customer motives or employee intentions.'],
  ['unsupported_forecast', /\b(?:forecast|predict)(?:s|ing)?\b/,
    'Forecasting is unavailable. I can compare recorded revenue, deal counts, and average deal size between periods.'],
  ['off_topic', /\b(?:write|tell|compose|generate)\b.*\b(?:poem|joke|story|(?:python|javascript|sorting) (?:script|code|algorithm))\b/,
    'Julie helps with recorded sales and Sphere workflows. General writing and programming are outside that scope.'],
];

function limitFor(text: string, draftOpen: boolean) {
  const mutation = draftOpen && sandboxMutation(text);
  const draftUpdate = mutation && mutation.verb.toLowerCase() === 'update' &&
    !savedTransactionReference.test(mutation.target) &&
    !/\b(?:all|every|multiple|data|tables?|databases?)\b/i.test(mutation.target);
  const match = limitations.find(([code, pattern]) =>
    !(code === 'unauthorized_mutation' && (draftUpdate || lessonMutation.test(text.trim()))) && pattern.test(text));
  return match && { code: match[0], message: match[2] };
}

export function splitSupportedRequest(message: string, maskedText: (text: string) => string, { draftOpen = false } = {}) {
  const overall = limitFor(maskedText(message), draftOpen);
  const clauses = message.split(/(\s+(?:and|also|plus|then)\s+|;\s*|(?<=[.!?])\s+(?=\p{L}))/iu);
  const supported = [];
  const notices = new Map<string, string>();
  for (let index = 0; index < clauses.length; index += 2) {
    const clause = clauses[index].trim().replace(/^(?:and|also|plus|then)\s+/i, '');
    const limit = limitFor(maskedText(clause), draftOpen);
    if (limit) notices.set(limit.code, limit.message);
    else if (clause) supported.push(supported.length ? clauses[index - 1] + clause : clause);
  }
  if (!notices.size) return overall ? { supported: '', notices: [overall] } : { supported: message, notices: [] };
  if (overall && !notices.has(overall.code)) return { supported: '', notices: [overall] };
  const candidate = supported.join('').trimStart().replace(/^(?:also|then)\s+/i, '');
  return {
    supported: candidate && !limitFor(maskedText(candidate), draftOpen) ? candidate : '',
    notices: [...notices].map(([code, message]) => ({ code, message })),
  };
}
