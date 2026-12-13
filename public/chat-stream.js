import MarkdownIt from 'markdown-it';
import { safe } from './ui.js';

const renderer = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable('image');
const rules = renderer.renderer.rules;
const currencySymbols = { USD: '$', CAD: '$', EUR: '€', GBP: '£' };
const showCurrencySymbol = text => text.replace(/\b(USD|CAD|EUR|GBP)([ \u00a0\u202f]+)(-?)(?=\d[\d,]*\.\d{2}(?![\d.]))/g,
  (_, code, space, sign) => `${code}${space}${sign}${currencySymbols[code]}`);
rules.text = (tokens, index) => safe(showCurrencySymbol(tokens[index].content));
rules.table_open = () => '<div class="markdown-table ds-focus" role="region" aria-label="Table in reply" tabindex="0"><table>\n';
rules.table_close = () => '</table></div>\n';

const minimumShortReplyMs = 240;

export function completeMarkdown(source) {
  const lines = source.split('\n');
  let fence = null;
  for (const line of lines) {
    const delimiter = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (!delimiter) continue;
    if (!fence) fence = delimiter[1];
    else if (delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = null;
  }
  if (fence) return source + '\n' + fence;

  const line = lines.at(-1);
  const open = [];
  for (const match of line.matchAll(/(?<!\\)(`+|\*{1,3}|_{1,3})/g)) {
    const [token] = match;
    const previous = line[match.index - 1] ?? ' ';
    const next = line[match.index + token.length];
    if (open.at(-1)?.token === token && !/\s/.test(previous)) {
      open.pop();
    } else if (!open.at(-1)?.token.startsWith('`') && /\s|[([{]/.test(previous)) {
      if (next === undefined) return source.slice(0, -token.length) + open.reverse().map(entry => entry.token).join('');
      if (!/\s/.test(next)) open.push({ token, index: match.index });
    }
  }
  if (!open.length) return source;
  return source.trimEnd() + open.reverse().map(entry => entry.token).join('');
}

export function renderText(text, markdown, partial = false) {
  if (!markdown) return `<p>${safe(showCurrencySymbol(text))}</p>`;
  return renderer.render(partial ? completeMarkdown(text) : text);
}

export async function requestReply(body, onEvent) {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
    throw new Error('The assistant did not open a reply stream.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let final = null;
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const type = frame.match(/^event: (.+)$/m)?.[1];
        const data = frame.match(/^data: (.+)$/m)?.[1];
        if (!data) continue;
        const event = JSON.parse(data);
        if (type === 'failed') throw new Error(event.error);
        if (type === 'done') final = event;
        else onEvent(type, event);
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  if (!final) throw new Error('The reply stream stopped before it finished.');
  return final;
}

export function createReplyPreview({ paint, metadata }) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const startedAt = performance.now();
  let target = [];
  let shown = 0;
  let frame = 0;
  let hold = 0;
  let markdown = false;
  let complete = null;

  function reveal() {
    if (frame || hold) return;
    if (motion.matches || document.hidden) {
      shown = target.length;
      paint(target.join(''), markdown, true);
      complete?.();
      return;
    }
    const delay = target.length <= 125 ? minimumShortReplyMs - (performance.now() - startedAt) : 0;
    if (delay > 0) {
      hold = setTimeout(() => { hold = 0; reveal(); }, delay);
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = 0;
      shown = Math.min(target.length, shown + Math.max(2, Math.ceil((target.length - shown) / 5)));
      paint(target.slice(0, shown).join(''), markdown, shown !== target.length);
      if (shown < target.length) reveal();
      else complete?.();
    });
  }

  function stop() {
    cancelAnimationFrame(frame);
    clearTimeout(hold);
  }

  return {
    receive(type, event) {
      if (type === 'interpretation') {
        markdown = event.markdown;
        metadata(event);
      }
      if (type === 'delta') {
        target.push(...Array.from(event.text));
        if (hold && target.length > 125) {
          clearTimeout(hold);
          hold = 0;
        }
        reveal();
      }
    },
    finish(reply) {
      markdown = Boolean(reply.markdown);
      target = Array.from(reply.markdown ?? reply.message);
      return new Promise(resolve => {
        const timeout = setTimeout(() => {
          stop();
          paint(target.join(''), markdown, false);
          resolve();
        }, 800);
        complete = () => { clearTimeout(timeout); resolve(); };
        reveal();
      });
    },
    stop,
  };
}
