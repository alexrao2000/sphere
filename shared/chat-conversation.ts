export const normalizeIntent = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[’']s\b/g, '').replace(/\s+&\s+/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const stripGreeting = (message: string) => message.replace(/^\s*(?:(?:hi|hey|hello)(?: there| sphere| julie)?|good (?:morning|afternoon|evening))[,:!]+\s*/i, '');

export const savedTransactionReference = /\b(?:sandbox|(?:saved|recorded|existing|latest|most recent) (?:deal|sale|transaction|record)s?)\b/i;

export const lessonMutation = /^(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:edit|update|change|set|delete|remove|revise)\s+(?:(?:my|the|a|that|this)\s+)?(?:(?:saved|remembered|stored)\s+)?(?:memory|lesson|definition|preference|alias|shorthand)s?\b/i;

export function sandboxMutation(message: string) {
  if (lessonMutation.test(stripGreeting(message).trim())) return null;
  return /^(?:(?:can|could|would) you\s+|i (?:want|need|would like) to\s+)?(?:please\s+)?(?<verb>edit|update|change|set|delete|remove)\s+(?<target>.+)$/is.exec(stripGreeting(message).trim())?.groups;
}

const identityQuestion = /^(?:(?:please|julie) )?(?:what(?: is|s)? (?:your name|the name of this assistant)|who (?:are you|am i talking to)|what (?:can|should) i call you|(?:tell me|may i ask) your name|do you have a name|(?:can you )?introduce yourself)(?: please)?$/;
const identityFollowUp = /^(?:(?:how come )?you (?:don ?t|do not) (?:even )?know|(?:why|how) (?:don ?t you|do you not) know|(?:did you forget|you forgot)) your (?:own )?name$/;
const nameReaction = /^(?:(?:oh|ah|so|wait) )?\p{L}{2,24} (?:huh|right|really|is it|i see|then)$/u;

function socialIntent(message: string, previousTopic?: string) {
  const wave = /^\s*👋[\u{1f3fb}-\u{1f3ff}]?\s*$/u;
  const text = wave.test(message) ? 'hello' : normalizeIntent(stripGreeting(message)) || normalizeIntent(message);
  if (/^(?:(?:hi|hey|hello|hiya|howdy)(?: there| sphere| julie| team| everyone)?|good (?:morning|afternoon|evening)|what(?: s)? up|how(?: s)? it going|how are you(?: doing)?)$/.test(text)) {
    return 'greeting';
  }
  if (/^(?:(?:thanks|thank you)(?: a lot| so much)?|thx|ty|okay thanks)$/.test(text)) return 'thanks';
  if (/^(?:bye|goodbye|see you later)$/.test(text)) return 'farewell';
  if (/^(?:can you hear me|are you (?:still )?there|anyone there)$/.test(text)) return 'presence';
  if (/^(?:(?:what (?:does|can)|how does) (?:this |the )?(?:platform|app|dashboard|sphere) (?:do|work)|what is (?:this |the )?(?:platform|app|dashboard|sphere)(?: for)?|what can i do here)$/.test(text)) {
    return 'platform';
  }
  if (identityQuestion.test(text) || identityFollowUp.test(text)) return 'identity';
  if (previousTopic === 'identity' && nameReaction.test(text)) return 'nameReaction';
  if (/^(?:help|(?:what can you do|how can you help)(?: me)?|what can you help(?: me)? with)$/.test(text)) {
    return 'help';
  }
  return null;
}

export const assistantIntroduction = 'I’m Julie, your sales assistant in Sphere.';

const socialReplies = {
  greeting: 'Hey! What can I help you with?',
  thanks: 'You’re welcome!',
  farewell: 'See you!',
  presence: 'I’m here.',
  identity: assistantIntroduction,
  nameReaction: 'It’s Julie.',
  help: 'I can look up deals, summarize sales, or open the form for a new transaction.',
  platform: 'Sphere tracks sales as they come in. Browse revenue and deals by continent or country, ask Julie to find or summarize transactions, and use New transaction to log a sale.',
};

export function asksForHelp(message: string) {
  return socialIntent(message) === 'help';
}

export function socialReply(message: string, previousTopic?: string) {
  const intent = socialIntent(message, previousTopic);
  if (!intent) return null;
  const reply = socialReplies[intent];
  if (!reply) return null;
  const topic = intent === 'identity' || intent === 'nameReaction' ? 'identity' : undefined;
  return { kind: 'note' as const, message: reply, ...(topic && { topic }) };
}

export type ConversationEntry = {
  kind?: string;
  topic?: string;
  message?: string;
  tool?: string;
  files?: readonly string[];
  contexts?: readonly { label?: string }[];
};

const isReply = (entry: ConversationEntry | null | undefined) => ['note', 'apply', 'clarify', 'confirm', 'tool'].includes(entry?.kind ?? '');

function replyTopic(reply: ConversationEntry | null | undefined) {
  return reply?.topic === 'identity' || (reply?.kind === 'note' && reply.message === socialReplies.identity)
    ? 'identity' : undefined;
}

export const previousReplyTopic = (entries: readonly (ConversationEntry | null | undefined)[]) => replyTopic(entries.findLast(isReply));

function shortTitle(message: string) {
  return stripGreeting(message).replace(/\s+/g, ' ').trim()
    .replace(/^(?:please\s+)?(?:(?:show|give) me\s+|can you (?:help me )?|what (?:is|was) (?:our|the) )/i, '')
    .replace(/[.!?]+$/, '').trim();
}

const titleWidth = 42;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function fitConversationTitle(title: string) {
  const characters = [];
  for (const { segment } of graphemes.segment(title)) {
    if (characters.length === titleWidth) {
      const excerpt = characters.slice(0, -1).join('');
      const space = excerpt.lastIndexOf(' ');
      return `${space > titleWidth / 2 ? excerpt.slice(0, space) : excerpt}…`;
    }
    characters.push(segment);
  }
  return title;
}

function conversationLabel(entries: readonly (ConversationEntry | null | undefined)[]) {
  let greetingTitle;
  let previousTopic: string | undefined;
  for (const entry of entries) {
    if (entry?.kind !== 'user') {
      if (isReply(entry)) previousTopic = replyTopic(entry);
      continue;
    }
    const message = typeof entry.message === 'string' ? entry.message : '';
    const social = socialIntent(message, previousTopic);
    if (message && !social && !/^(?:ok|okay|got it|sounds good|cool)$/.test(normalizeIntent(message))) {
      const title = shortTitle(message);
      if (title) return { title: title.charAt(0).toUpperCase() + title.slice(1), message };
    }
    if (entry.files?.[0]) return { title: `Review ${entry.files[0]}` };
    if (typeof entry.contexts?.[0]?.label === 'string') return { title: entry.contexts[0].label };
    if (social === 'identity' || social === 'nameReaction') greetingTitle = 'Meet Julie';
    else if (social === 'help') greetingTitle = 'Using Julie';
    else if (social === 'platform') greetingTitle = 'Using Sphere';
    else greetingTitle ??= 'Greeting with Julie';
  }
  if (entries.some(entry => entry?.tool === 'open_transaction_form')) return { title: 'New transaction' };
  return { title: greetingTitle || 'Draft' };
}

export function conversationTitle(entries: readonly (ConversationEntry | null | undefined)[]) {
  return fitConversationTitle(conversationLabel(entries).title);
}

export function conversationTitlePrompt(entries: readonly (ConversationEntry | null | undefined)[]) {
  const { title, message } = conversationLabel(entries);
  return message && fitConversationTitle(title) !== title ? message.slice(0, 1600) : null;
}
