import { byId, describeFilters, getStored, icon, money, putStored, safe } from './ui.js';
import { createReplyPreview, renderText, requestReply } from './chat-stream.js';
import { mountTransaction } from './transactions.js';

const suggestions = ['Show me John’s deals', 'Sarah’s deals in the West', 'Deals over $20k'];
const clipboardAvailable = Boolean(navigator.clipboard);
const transcript = byId('chat-transcript');
const chatScroll = byId('chat-scroll');
const input = byId('chat-input');
const sendButton = byId('chat-send');
const suggestionsPanel = byId('chat-suggestions');

function insightText(insight) {
  const direction = insight.percent > 0 ? 'rose' : 'fell';
  const deal = money(insight.dealCents, insight.currency);
  const before = money(insight.beforeCents, insight.currency);
  const after = money(insight.afterCents, insight.currency);
  return {
    summary: `Average deal size in ${insight.region} ${direction} ${Math.abs(insight.percent)}%.`,
    detail: `${insight.currency} deals moved from ${before} to ${after} after a ${deal} sale to ${insight.customer}. Baseline: ${insight.sampleSize} recent deals.`,
  };
}

function messageActions(index, placeholder = false) {
  if (!clipboardAvailable) return '';
  return `<div class="message-actions ${placeholder ? 'placeholder' : ''}">
    <button class="bare-icon ds-focus" type="button" data-copy="${index}" aria-label="Copy message" title="Copy message">${icon('copy')}</button>
  </div>`;
}

function confidenceLabel(level) {
  return level === 'Confirmed' ? 'Confirmed' : level ? `${level} confidence` : 'Sales assistant';
}

function reportText(report) {
  if (report.metric === 'count') return `${report.count.toLocaleString('en-US')} matching transactions`;
  if (report.metric === 'reps') return `${report.count.toLocaleString('en-US')} active reps`;
  if (report.metric === 'repeat') return `${report.count.toLocaleString('en-US')} repeat customers`;
  if (!report.count && report.metric === 'largest') return 'No matching deals';
  if (!report.count && report.metric === 'average') return 'No matching deals to average';
  const value = money(report.cents, report.currency, 2);
  const label = { average: 'Average deal size', largest: 'Largest deal', revenue: 'Total revenue' }[report.metric];
  return `${label} · ${value} ${report.usdEquivalent ? 'USD equivalent' : report.currency}`;
}

function markup(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function mountAssistant() {
  const block = markup(`<article class="message agent-message" aria-busy="true">
    <header class="reply-head"><div class="confidence"><span></span><strong>Interpreting…</strong></div></header>
    <div class="reply-text"></div><div class="reply-controls"></div>${messageActions(0, true)}
  </article>`);
  block.setAttribute('aria-live', 'off');
  return block;
}

function setConfidence(block, level) {
  const status = block.querySelector('.confidence');
  status.dataset.level = level?.toLowerCase() || 'ready';
  status.lastElementChild.textContent = confidenceLabel(level);
}

function settleAssistant(block, item, index, active, onTransactionChange) {
  setConfidence(block, item.confidence);
  const description = describeFilters(item.filters);
  const body = block.querySelector('.reply-text');
  const rendered = renderText(item.markdown ?? item.message, Boolean(item.markdown));
  if (body.innerHTML !== rendered) body.innerHTML = rendered;
  const controls = block.querySelector('.reply-controls');
  controls.innerHTML = `
    ${description.length ? `<div class="interpretation">${description.map(part => `<span>${safe(part.label)}</span>`).join('')}</div>` : ''}
    ${item.report ? `<p class="reply-report">${safe(reportText(item.report))}</p>` : ''}
    ${item.choices?.length ? `<div class="choices">
      ${item.choices.map(choice => `<button class="compact-choice ds-focus" type="button" ${active ? '' : 'disabled'}
        data-choice="${safe(choice)}" data-reply="${safe(item.turnId)}">${safe(choice)}</button>`).join('')}
    </div>` : ''}
  `;
  if (item.kind === 'tool' && item.tool === 'open_transaction_form') {
    mountTransaction(controls, item, onTransactionChange);
  }
  const actions = block.querySelector('.message-actions');
  if (actions) {
    for (const button of actions.children) {
      if (button.dataset.copy !== undefined) button.dataset.copy = index;
    }
    actions.classList.remove('placeholder');
  }
  block.removeAttribute('aria-busy');
  block.removeAttribute('aria-live');
}

function mountMessage(item, index, latestChoice, onTransactionChange) {
  if (item.kind === 'user') {
    return markup(`<article class="message user-message" aria-label="Your message"><p>${safe(item.message)}</p>${messageActions(index)}</article>`);
  }
  if (item.kind === 'insight') {
    const { summary, detail } = insightText(item.insight);
    return markup(`<article class="message insight-message" aria-label="Live insight">
      <div class="insight-title">${icon('trend')}<span>Live insight</span></div>
      <p><strong>${safe(summary)}</strong></p><p>${safe(detail)}</p>
      ${messageActions(index)}
    </article>`);
  }
  if (item.kind === 'failed') {
    return markup(`<article class="message error-message"><p>${safe(item.message)}</p>
      <button class="compact-choice ds-focus" type="button" data-retry="${index}">Retry</button>
    </article>`);
  }
  const block = mountAssistant();
  settleAssistant(block, item, index, item.turnId === latestChoice, onTransactionChange);
  return block;
}

function waitForPaint() {
  return new Promise(resolve => {
    if (document.visibilityState !== 'visible') return resolve();
    const timeout = setTimeout(resolve, 150);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timeout);
      resolve();
    }));
  });
}

export function createChat({ setFilters }) {
  const scope = getStored(localStorage, 'salesroom.scope', null) || crypto.randomUUID();
  putStored(localStorage, 'salesroom.scope', scope);
  const entries = getStored(sessionStorage, 'salesroom.entries', []);
  const seen = new Set(getStored(sessionStorage, 'salesroom.insights', []));
  let latestChoice = getStored(sessionStorage, 'salesroom.choice', null);
  let sending = false;
  let pendingBlock = null;
  let bookmark = null;

  suggestionsPanel.innerHTML = suggestions.map(text =>
    `<button class="suggestion ds-focus" type="button" data-suggestion="${safe(text)}">${safe(text)}</button>`,
  ).join('');
  for (const [index, entry] of entries.entries()) {
    if (entry) transcript.append(mountMessage(entry, index, latestChoice, onTransactionChange));
  }
  if (transcript.childElementCount) byId('assistant').dataset.chatState = 'conversation';

  const followTail = () => chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight < 70;
  const scrollTail = () => { chatScroll.scrollTop = chatScroll.scrollHeight; };
  const saveEntries = () => {
    putStored(sessionStorage, 'salesroom.entries', entries);
    putStored(sessionStorage, 'salesroom.choice', latestChoice);
  };

  function addEntry(item) {
    const index = entries.push(item) - 1;
    transcript.insertBefore(mountMessage(item, index, latestChoice, onTransactionChange), pendingBlock);
    byId('assistant').dataset.chatState = 'conversation';
    saveEntries();
  }

  function onTransactionChange(status) {
    saveEntries();
    if (status === 'saved') byId('chat-status').textContent = 'Transaction saved.';
    if (status) input.focus({ preventScroll: true });
  }

  function focusTransaction() {
    const field = transcript.querySelector('form.transaction-form input');
    if (!field) return;
    field.scrollIntoView({ block: 'nearest' });
    field.focus({ preventScroll: true });
  }

  function openTransaction() {
    if (!transcript.querySelector('form.transaction-form')) {
      addEntry({ kind: 'tool', tool: 'open_transaction_form', message: 'Enter the deal details below.' });
    }
    focusTransaction();
  }

  function resize() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 118)}px`;
  }

  function updateSendButton() {
    sendButton.disabled = sending || !input.value.trim();
  }

  async function send(message, replyTo, retryButton) {
    if (sending || !message.trim()) return;
    sending = true;
    if (retryButton) {
      entries[Number(retryButton.dataset.retry)] = null;
      retryButton.closest('article').remove();
    } else {
      addEntry({ kind: 'user', message });
    }
    transcript.querySelectorAll('button[data-choice]').forEach(button => { button.disabled = true; });
    latestChoice = null;
    saveEntries();
    const status = byId('chat-status');
    updateSendButton();
    input.value = '';
    putStored(sessionStorage, 'salesroom.draft', '');
    resize();
    status.textContent = 'Interpreting your question.';
    sendButton.setAttribute('aria-busy', 'true');
    const block = mountAssistant();
    pendingBlock = block;
    transcript.append(block);
    scrollTail();
    const preview = createReplyPreview({
      paint(text, markdown, partial) {
        const follow = followTail();
        block.querySelector('.reply-text').innerHTML = renderText(text, markdown, partial);
        if (follow) scrollTail();
      },
      metadata: level => setConfidence(block, level),
    });

    try {
      const response = await requestReply({ scope, message, replyTo }, preview.receive);
      if (response.kind === 'tool' && transcript.querySelector('form.transaction-form')) {
        response.kind = 'note';
        response.message = 'Your transaction form is already open.';
      }
      await preview.finish(response);
      const follow = followTail();
      const index = entries.push(response) - 1;
      latestChoice = response.choices?.length ? response.turnId : null;
      settleAssistant(block, response, index, true, onTransactionChange);
      pendingBlock = null;
      saveEntries();
      if (follow) scrollTail();
      status.textContent = [confidenceLabel(response.confidence), response.message, response.report && reportText(response.report)]
        .filter(Boolean).join('. ');
      if (response.kind === 'apply') {
        await waitForPaint();
        setFilters(response.filters);
      }
      if (response.tool === 'open_transaction_form' && !input.value) focusTransaction();
    } catch {
      preview.stop();
      block.remove();
      pendingBlock = null;
      addEntry({ kind: 'failed', message: 'Couldn’t reach the assistant.', request: { message, replyTo } });
      scrollTail();
      status.textContent = 'Message failed. Retry to send it again.';
    } finally {
      sending = false;
      updateSendButton();
      sendButton.removeAttribute('aria-busy');
    }
  }

  byId('chat-form').addEventListener('submit', event => {
    event.preventDefault();
    send(input.value.trim());
  });
  input.addEventListener('input', () => {
    resize();
    updateSendButton();
    putStored(sessionStorage, 'salesroom.draft', input.value);
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!sendButton.disabled) byId('chat-form').requestSubmit();
    }
  });
  suggestionsPanel.addEventListener('click', event => {
    const suggestion = event.target.closest('button')?.dataset.suggestion;
    if (!suggestion) return;
    input.focus({ preventScroll: true });
    send(suggestion);
  });
  transcript.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { choice, reply, retry, copy } = button.dataset;
    if (choice || retry !== undefined) {
      input.focus({ preventScroll: true });
      if (retry !== undefined) {
        const { message, replyTo } = entries[Number(retry)].request;
        send(message, replyTo, button);
      } else {
        send(choice, reply);
      }
    }
    if (copy !== undefined) writeMessage(entries[Number(copy)]);
  });

  function readable(item) {
    if (item.kind === 'insight') return Object.values(insightText(item.insight)).join(' ');
    return [item.message, ...describeFilters(item.filters).map(part => part.label), item.report && reportText(item.report)].filter(Boolean).join(' ');
  }

  function writeMessage(item) {
    navigator.clipboard.writeText(readable(item)).then(() => {
      byId('chat-status').textContent = 'Message copied.';
    }).catch(() => { byId('chat-status').textContent = 'Could not copy the message.'; });
  }

  input.value = getStored(sessionStorage, 'salesroom.draft', '');
  resize();
  updateSendButton();
  scrollTail();

  return {
    openTransaction,
    prefill({ question, scope }) {
      const previous = input.value.trimEnd();
      const draft = (previous || question) + scope;
      if (draft.length <= input.maxLength && !(scope && previous.endsWith(scope))) {
        input.value = draft;
        putStored(sessionStorage, 'salesroom.draft', draft);
      }
      resize();
      updateSendButton();
      input.focus({ preventScroll: true });
    },
    receiveInsights(insights) {
      const follow = followTail();
      let added = 0;
      for (const insight of insights) {
        if (seen.has(insight.id)) continue;
        seen.add(insight.id);
        addEntry({ kind: 'insight', insight });
        added += 1;
      }
      putStored(sessionStorage, 'salesroom.insights', [...seen]);
      if (follow) scrollTail();
      return added;
    },
    rememberViewport() {
      if (!chatScroll.clientHeight) return;
      const top = chatScroll.getBoundingClientRect().top;
      const anchor = followTail() ? null : [...transcript.children]
        .find(message => message.getBoundingClientRect().bottom > top);
      bookmark = anchor && { anchor, offset: anchor.getBoundingClientRect().top - top };
    },
    restoreViewport() {
      resize();
      if (!bookmark?.anchor.isConnected) {
        scrollTail();
        return;
      }
      const offset = bookmark.anchor.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top;
      chatScroll.scrollTop += offset - bookmark.offset;
    },
  };
}
