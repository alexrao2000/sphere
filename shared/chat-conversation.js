export const normalizeIntent = text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[’']s\b/g, '').replace(/\s+&\s+/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const stripGreeting = message => message.replace(/^\s*(?:(?:hi|hey|hello)(?: there| sphere)?|good (?:morning|afternoon|evening))[,:!]+\s*/i, '');

function socialIntent(message) {
  const wave = /^\s*👋[\u{1f3fb}-\u{1f3ff}]?\s*$/u;
  const text = wave.test(message) ? 'hello' : normalizeIntent(stripGreeting(message)) || normalizeIntent(message);
  if (/^(?:(?:hi|hey|hello|hiya|howdy)(?: there| sphere| team| everyone)?|good (?:morning|afternoon|evening)|what(?: s)? up|how(?: s)? it going|how are you(?: doing)?)$/.test(text)) {
    return 'greeting';
  }
  if (/^(?:(?:thanks|thank you)(?: a lot| so much)?|thx|ty|okay thanks)$/.test(text)) return 'thanks';
  if (/^(?:bye|goodbye|see you later)$/.test(text)) return 'farewell';
  if (/^(?:(?:what (?:does|can)|how does) (?:this |the )?(?:platform|app|dashboard|sphere) (?:do|work)|what is (?:this |the )?(?:platform|app|dashboard|sphere)(?: for)?|what can i do here)$/.test(text)) {
    return 'platform';
  }
  if (/^(?:help|(?:what can you do|how can you help)(?: me)?|what can you help(?: me)? with|who are you)$/.test(text)) {
    return 'help';
  }
  return null;
}

const socialReplies = {
  greeting: 'Hey! What can I help you with?',
  thanks: 'You’re welcome!',
  farewell: 'See you!',
  help: 'I can look up deals, summarize sales, or open the form for a new transaction.',
  platform: 'Sphere tracks sales as they come in. Browse revenue and deals by continent or country, ask Julie to find or summarize transactions, and use New transaction to log a sale.',
};

export const socialReply = message => socialReplies[socialIntent(message)] ?? null;

function shortTitle(message) {
  const title = stripGreeting(message).replace(/\s+/g, ' ').trim()
    .replace(/^(?:please\s+)?(?:(?:show|give) me\s+|can you (?:help me )?|what (?:is|was) (?:our|the) )/i, '')
    .replace(/[.!?]+$/, '').trim();
  const words = [...title];
  if (words.length > 64) {
    const excerpt = words.slice(0, 64).join('');
    const space = excerpt.lastIndexOf(' ');
    return space > 44 ? excerpt.slice(0, space) : excerpt;
  }
  return title;
}

export function conversationTitle(entries) {
  let greetingTitle;
  for (const entry of entries) {
    if (entry?.kind !== 'user') continue;
    const message = entry.message || '';
    const social = socialIntent(message);
    if (message && !social && !/^(?:ok|okay|got it|sounds good|cool)$/.test(normalizeIntent(message))) {
      const title = shortTitle(message);
      if (title) return title.charAt(0).toUpperCase() + title.slice(1);
    }
    if (entry.files?.[0]) return `Review ${entry.files[0]}`;
    if (entry.contexts?.[0]?.label) return entry.contexts[0].label;
    if (social === 'help') greetingTitle = 'Using Julie';
    else if (social === 'platform') greetingTitle = 'Using Sphere';
    else greetingTitle ??= 'Greeting with Julie';
  }
  if (entries.some(entry => entry?.tool === 'open_transaction_form')) return 'New transaction';
  return greetingTitle || 'Draft';
}
