import { byId, describeFilters, getStored, icon, localDateTime, money, putStored, safe } from './ui.js';
import { createReplyPreview, renderText, requestReply } from './chat-stream.js';
import { componentChip, createComposer } from './chat-composer.js';
import { mountTransaction } from './transactions.js';
import { maxFileCount, maxFileText, textFileName, validChatFiles } from './chat-files.js';
import { conversationTitle } from './chat-conversation.js';
import { transactionViewUrl } from './filters.js';

const suggestions = ['Show me John’s deals', 'Deals over $20k', 'What is our total revenue?'];
const greetings = ['What can I help you with?', 'What would you like to look into?', 'What are you curious about?'];
const historyKey = 'salesroom.conversations';
const activeKey = 'salesroom.activeChat';
const insightId = '00000000-0000-4000-8000-000000000001';
const clipboardAvailable = Boolean(navigator.clipboard);
const transcript = byId('chat-transcript');
const chatScroll = byId('chat-scroll');
const input = byId('chat-input');
const sendButton = byId('chat-send');
const suggestionsPanel = byId('chat-suggestions');

const visiblePart = part => typeof part === 'string' ? part : part.kind === 'file'
  ? { label: part.file.name, icon: 'file' }
  : { label: part.context.label || part.context.question, icon: part.context.icon };

function draftContent(draft) {
  const contexts = [], files = [];
  let text = '';
  for (const part of draft) {
    if (typeof part === 'string') text += part;
    else {
      if (text && !/\s$/.test(text)) text += ' ';
      if (part.kind === 'file') files.push(part.file);
      else contexts.push(part.context);
    }
  }
  return { text, contexts, files };
}

function wireMessage(message, contexts) {
  if (!contexts.length) return message;
  const scopes = [...new Set(contexts.map(item => item.scope.trim()).filter(Boolean))];
  const text = message.replace(/\s+\b(?:in|from|by|for|about|across|on|with)$/i, '');
  return [text || contexts[0].question, scopes.join(' and ')].filter(Boolean).join(' ');
}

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

function copySelectedUserMessage(event) {
  const selection = window.getSelection();
  if (!event.clipboardData || selection?.rangeCount !== 1 || selection.isCollapsed) return;
  const displayed = selection.toString();
  if (!/^\n|\n$/.test(displayed)) return;

  const range = selection.getRangeAt(0);
  const { startContainer, endContainer } = range;
  const bubbleAt = node => (node instanceof Element ? node : node.parentElement)
    ?.closest('.user-message')?.firstElementChild;
  const bubble = bubbleAt(startContainer) ?? bubbleAt(endContainer);
  if (!bubble || !range.intersectsNode(bubble)) return;

  const textRange = range.cloneRange();
  if (!bubble.contains(startContainer)) textRange.setStart(bubble, 0);
  if (!bubble.contains(endContainer)) textRange.setEnd(bubble, bubble.childNodes.length);
  const text = textRange.toString();
  if (!text || text === displayed || text.trim() !== displayed.trim()) return;

  event.clipboardData.setData('text/plain', text);
  event.preventDefault();
}

function confidenceLabel(level) {
  return level === 'Confirmed' ? 'Confirmed' : level ? `${level} confidence` : 'Julie';
}

function reportText(report) {
  if (report.metric === 'count' && report.deals) return '';
  if (report.metric === 'count') return `${report.count.toLocaleString('en-US')} matching transactions`;
  if (report.metric === 'reps') return `${report.count.toLocaleString('en-US')} active reps`;
  if (report.metric === 'repNames') return report.names.length
    ? `Sales reps with recorded deals · ${report.names.join(', ')}` : 'No reps have recorded deals in this scope';
  if (report.metric === 'repeat') return `${report.count.toLocaleString('en-US')} repeat customers`;
  if (!report.count && report.metric === 'largest') return 'No matching deals';
  if (!report.count && report.metric === 'average') return 'No matching deals to average';
  const value = money(report.cents, report.currency, 2);
  const label = { average: 'Average deal size', largest: 'Largest deal', revenue: 'Total revenue' }[report.metric];
  const amount = `${value} ${report.usdEquivalent ? 'USD equivalent' : report.currency}`;
  return report.deal
    ? [label, report.deal.customer, amount, report.deal.rep, localDateTime(report.deal.date)].join(' · ')
    : `${label} · ${amount}`;
}

function reportSummaries(item) {
  const reports = item.reports ?? (item.report ? [item.report] : []);
  return reports.filter(report => !item.listTransactions || report.metric !== 'count').map(reportText).filter(Boolean);
}

function dealAmount(deal) {
  return `${money(deal.amountCents, deal.currency, 2)} ${deal.currency}`;
}

function renderDeals(deals) {
  if (!deals?.length) return '';
  return `<p class="reply-deals-label">Most recent deals</p>
    <ul class="reply-deals" aria-label="Most recent deals">${deals.map(deal => `<li>
      <strong>${safe(deal.customer)}</strong><span>${safe(dealAmount(deal))}</span>
      <small>${safe(deal.rep)} · ${safe(localDateTime(deal.date))}</small>
    </li>`).join('')}</ul>`;
}

function markup(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function mountAssistant() {
  const block = markup(`<article class="message agent-message" aria-busy="true">
    <header class="reply-head"><div class="confidence"><span></span><strong>Interpreting…</strong></div></header>
    <details class="decision-trace" hidden>
      <summary class="ds-focus">Decision trace</summary>
      <p class="trace-reason"></p><p class="trace-id" hidden>Trace ID <code></code></p>
    </details>
    <div class="reply-interpretation"></div>
    <div class="reply-text"></div><div class="reply-controls"></div>${messageActions(0, true)}
  </article>`);
  block.setAttribute('aria-live', 'off');
  return block;
}

function setConfidence(block, level) {
  const status = block.querySelector('.confidence');
  status.closest('.reply-head').hidden = !level;
  status.dataset.level = level?.toLowerCase() || 'ready';
  status.lastElementChild.textContent = confidenceLabel(level);
}

function traceLabel(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return 'Decision trace';
  if (durationMs === 0) return 'Thought for <1 ms';
  const time = durationMs < 1000 ? `${durationMs} ms` : `${Math.round(durationMs / 100) / 10} s`;
  return `Thought for ${time}`;
}

function showInterpretation(block, { confidence, filters, trace }) {
  setConfidence(block, confidence);
  const disclosure = block.querySelector('.decision-trace');
  disclosure.hidden = !trace;
  if (trace) {
    const summary = disclosure.querySelector('summary');
    const label = traceLabel(trace.durationMs);
    if (summary.textContent !== label) summary.textContent = label;
    const reason = disclosure.querySelector('.trace-reason');
    const text = `${trace.route} · ${trace.reason}`;
    if (reason.textContent !== text) reason.textContent = text;
    const traceId = disclosure.querySelector('.trace-id');
    traceId.hidden = !trace.id;
    if (trace.id) traceId.lastElementChild.textContent = trace.id;
  }
  const description = describeFilters(filters);
  const interpretation = block.querySelector('.reply-interpretation');
  const content = description.length
    ? `<div class="interpretation">${description.map(part => `<span>${safe(part.label)}</span>`).join('')}</div>` : '';
  if (interpretation.innerHTML !== content) interpretation.innerHTML = content;
}

function settleAssistant(block, item, index, active, onTransactionChange) {
  showInterpretation(block, item);
  const body = block.querySelector('.reply-text');
  const transactionForm = item.kind === 'tool' && item.tool === 'open_transaction_form';
  body.hidden = transactionForm;
  const rendered = transactionForm ? '' : renderText(item.markdown ?? item.message, Boolean(item.markdown));
  if (body.innerHTML !== rendered) body.innerHTML = rendered;
  const answer = body.lastElementChild;
  if (item.kind === 'apply') {
    const link = `<a class="reply-table-link ds-focus" data-transaction-view href="${safe(transactionViewUrl(item.filters ?? {}))}">View transactions</a>`;
    if (answer?.matches('p')) answer.insertAdjacentHTML('beforeend', ` ${link}`);
    else body.insertAdjacentHTML('beforeend', `<p>${link}</p>`);
  }
  const controls = block.querySelector('.reply-controls');
  controls.innerHTML = `
    ${reportSummaries(item).map(summary => `<p class="reply-report">${safe(summary)}</p>`).join('')}
    ${renderDeals(item.report?.deals)}
    ${item.choices?.length ? `<div class="choices">
      ${item.choices.map(choice => `<button class="compact-choice ds-focus" type="button" ${active ? '' : 'disabled'}
        data-choice="${safe(choice)}" data-reply="${safe(item.turnId)}">${safe(choice)}</button>`).join('')}
    </div>` : ''}
  `;
  if (transactionForm) {
    block.setAttribute('aria-label', 'Transaction form from Julie');
    mountTransaction(controls, item, onTransactionChange);
  }
  const actions = block.querySelector('.message-actions');
  if (transactionForm) actions?.remove();
  else if (actions) {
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
    const parts = item.parts ?? [
      ...(item.contexts ?? []).map(context => ({ label: context.label || context.question, icon: context.icon })),
      ...(item.files ?? []).map(name => ({ label: name, icon: 'file' })),
      item.message || '',
    ];
    const content = parts.map(part => typeof part === 'string' ? safe(part) : componentChip(part.label, part.icon)).join('');
    return markup(`<article class="message user-message" aria-label="Your message"><p>${content}</p>${messageActions(index)}</article>`);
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

function newConversation(id = crypto.randomUUID()) {
  const greeting = greetings[Math.floor(Math.random() * greetings.length)];
  return { id, greeting, entries: [], draft: [], latestChoice: null };
}

function upgradeDraft(thread) {
  if (Array.isArray(thread.draft)) return;
  thread.draft = [
    ...(thread.contexts ?? []).map(context => ({ kind: 'component', context })),
    ...(thread.files ?? []).map(file => ({ kind: 'file', file })),
    thread.draft || '',
  ].filter(Boolean);
  delete thread.contexts;
  delete thread.files;
}

export function createChat({ applyChatFilters }) {
  const panel = byId('assistant');
  const status = byId('chat-status');
  const historyButton = byId('toggle-chat-history');
  const historyList = byId('chat-history-list');
  const filePicker = byId('chat-files');
  const fileError = byId('chat-file-error');
  const scope = getStored(localStorage, 'salesroom.scope', null) || crypto.randomUUID();
  putStored(localStorage, 'salesroom.scope', scope);
  const saved = getStored(localStorage, historyKey, {});
  const running = new Map();
  let current;
  let bookmark = null;
  let unseenInsights = false;

  function persist(thread) {
    const previous = getStored(localStorage, historyKey, {});
    if (thread.entries.length || thread.draft.length) {
      thread.updatedAt = Date.now();
      previous[thread.id] = thread;
      saved[thread.id] = thread;
    } else {
      delete previous[thread.id];
      delete saved[thread.id];
    }
    putStored(localStorage, historyKey, previous);
  }

  if (!getStored(sessionStorage, 'salesroom.chatMigrated', false)) {
    const legacy = Object.assign(newConversation(), {
      legacy: true,
      entries: getStored(sessionStorage, 'salesroom.entries', []),
      latestChoice: getStored(sessionStorage, 'salesroom.choice', null),
      draft: getStored(sessionStorage, 'salesroom.draft', ''),
      contexts: getStored(sessionStorage, 'salesroom.draftComponents', []),
    });
    upgradeDraft(legacy);
    if (legacy.entries.length || legacy.draft.length) persist(legacy);
    putStored(sessionStorage, 'salesroom.chatMigrated', true);
  }

  suggestionsPanel.innerHTML = `<button class="suggestion ds-focus" type="button" data-transaction-suggestion>I’d like to log a new transaction.</button>` + suggestions.map(prompt =>
    `<button class="suggestion ds-focus" type="button" data-suggestion="${safe(prompt)}">${safe(prompt)}</button>`,
  ).join('');

  const followTail = () => chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight < 70;
  const scrollTail = () => { chatScroll.scrollTop = chatScroll.scrollHeight; };

  function showHistory(open) {
    panel.toggleAttribute('data-history-open', open);
    historyButton.setAttribute('aria-expanded', String(open));
  }

  function renderHistory() {
    historyList.innerHTML = Object.values(saved).sort((a, b) => b.updatedAt - a.updatedAt).map(thread => {
      const title = thread.id === insightId ? 'Live insights' : conversationTitle(thread.entries);
      return `<button type="button" class="chat-history-item ds-focus" data-conversation="${safe(thread.id)}"
        ${thread.id === current?.id ? 'aria-current="true"' : ''} title="${safe(title)}">${safe(title)}</button>`;
    }).join('') || '<p>No conversations yet</p>';
    historyButton.classList.toggle('has-insights', unseenInsights);
  }

  const editor = createComposer(input, draft => {
    current.draft = draft;
    updateSendButton();
    persist(current);
  });

  function updateSendButton() {
    const { text, contexts, files } = draftContent(current.draft);
    const request = wireMessage(text.trim(), contexts);
    const sending = running.has(current.id);
    byId('chat-draft-error').hidden = request.length <= 500;
    sendButton.disabled = sending || (!request && !files.length) || request.length > 500;
    if (sending) sendButton.setAttribute('aria-busy', 'true');
    else sendButton.removeAttribute('aria-busy');
    for (const button of transcript.querySelectorAll('button[data-choice]')) {
      button.disabled = sending || button.dataset.reply !== current.latestChoice;
    }
  }

  function onTransactionChange(thread, state) {
    persist(thread);
    if (thread !== current) return;
    if (state === 'saved') status.textContent = 'Transaction saved.';
    if (state) input.focus({ preventScroll: true });
  }

  function selectConversation(thread, focus = false) {
    current = thread;
    upgradeDraft(thread);
    if (thread.id === insightId) {
      unseenInsights = false;
      byId('chat-live-insights').hidden = true;
    }
    putStored(sessionStorage, activeKey, thread.id);
    showHistory(false);
    fileError.hidden = true;
    status.textContent = '';
    editor.render(thread.draft);
    byId('chat-greeting').textContent = thread.greeting;
    panel.dataset.chatState = thread.entries.length ? 'conversation' : 'empty';
    transcript.replaceChildren();
    for (const [index, entry] of thread.entries.entries()) {
      if (entry) transcript.append(mountMessage(entry, index, thread.latestChoice, state => onTransactionChange(thread, state)));
    }
    const pending = running.get(thread.id);
    if (pending) transcript.append(pending);
    renderHistory();
    updateSendButton();
    scrollTail();
    if (focus) input.focus({ preventScroll: true });
  }

  function addEntry(thread, item) {
    const index = thread.entries.push(item) - 1;
    persist(thread);
    if (thread === current) {
      transcript.insertBefore(mountMessage(item, index, thread.latestChoice, state => onTransactionChange(thread, state)),
        running.get(thread.id) ?? null);
      panel.dataset.chatState = 'conversation';
    }
    renderHistory();
  }

  function focusTransaction() {
    const field = transcript.querySelector('form.transaction-form input');
    if (!field) return;
    field.scrollIntoView({ block: 'nearest' });
    field.focus({ preventScroll: true });
  }

  function openTransaction() {
    if (!transcript.querySelector('form.transaction-form')) {
      addEntry(current, { kind: 'tool', tool: 'open_transaction_form', message: 'Enter the deal details below.' });
    }
    focusTransaction();
  }

  async function send(message, { replyTo, retryButton, contexts = [], files = [], parts } = {}) {
    const thread = current;
    const request = wireMessage(message, contexts) || (files.length ? 'Preview the attached files.' : '');
    if (running.has(thread.id) || !request.trim() || request.length > 500) return;
    if (retryButton) {
      thread.entries[Number(retryButton.dataset.retry)] = null;
      retryButton.closest('article').remove();
    } else {
      addEntry(thread, { kind: 'user', message, contexts, files: files.map(file => file.name), parts: parts?.map(visiblePart) });
    }
    const block = mountAssistant();
    running.set(thread.id, block);
    if (!replyTo && !retryButton) {
      thread.draft = [];
      editor.render([]);
      fileError.hidden = true;
    }
    updateSendButton();
    persist(thread);
    status.textContent = 'Julie is responding.';
    transcript.append(block);
    scrollTail();
    const preview = createReplyPreview({
      paint(text, markdown, partial) {
        const follow = thread === current && followTail();
        block.querySelector('.reply-text').innerHTML = renderText(text, markdown, partial);
        if (follow) scrollTail();
      },
      metadata(interpretation) {
        showInterpretation(block, interpretation);
        if (interpretation.tool === 'open_transaction_form') block.querySelector('.reply-text').hidden = true;
      },
    });

    try {
      const response = await requestReply({
        scope, message: request, replyTo, files, conversationId: thread.legacy ? undefined : thread.id,
      }, preview.receive);
      if (response.kind === 'tool' && thread.entries.some(entry => entry?.kind === 'tool' && !entry.status)) {
        response.kind = 'note';
        response.message = 'Your transaction form is already open.';
        if (response.trace) response.trace.reason = 'Julie kept your existing form open.';
      }
      await preview.finish(response);
      const follow = thread === current && followTail();
      const index = thread.entries.push(response) - 1;
      running.delete(thread.id);
      if (response.choices?.length) thread.latestChoice = response.turnId;
      else if (response.kind === 'apply' || response.message === 'Kept your current filters.') thread.latestChoice = null;
      if (thread === current) {
        settleAssistant(block, response, index, true, state => onTransactionChange(thread, state));
        if (follow) scrollTail();
        status.textContent = [response.confidence && confidenceLabel(response.confidence), response.message, ...reportSummaries(response)]
          .filter(Boolean).join('. ');
        if (response.kind === 'apply') {
          await waitForPaint();
          if (thread === current && applyChatFilters(response.filters)) {
            panel.dispatchEvent(new Event('salesroom:chat-filtered'));
          }
        }
        if (thread === current && response.kind === 'tool' && !thread.draft.length) focusTransaction();
      }
      persist(thread);
    } catch {
      preview.stop();
      block.remove();
      running.delete(thread.id);
      addEntry(thread, { kind: 'failed', message: 'Couldn’t reach Julie.', request: { message: request, replyTo, files } });
      if (thread === current) {
        scrollTail();
        status.textContent = 'Message failed. Retry to send it again.';
      }
    } finally {
      if (running.get(thread.id) === block) running.delete(thread.id);
      if (thread === current) updateSendButton();
    }
  }

  async function attachFiles(selected, point) {
    const thread = current;
    try {
      if (draftContent(thread.draft).files.length + selected.length > maxFileCount) throw new Error('Attach up to three files at a time.');
      if (selected.some(file => !textFileName.test(file.name))) throw new Error('Choose a CSV, TSV, JSON, Markdown, or plain text file.');
      if (selected.some(file => file.size > maxFileText * 4)) throw new Error('Each file can contain up to 12,000 characters.');
      const incoming = await Promise.all(selected.map(async file => ({ name: file.name, text: await file.text() })));
      if (incoming.some(file => !validChatFiles([file]))) throw new Error('Each file must contain readable text, up to 12,000 characters.');
      const { files } = draftContent(thread.draft);
      const added = incoming.filter(file => !files.some(item => item.name === file.name && item.text === file.text));
      if (!validChatFiles([...files, ...added])) throw new Error('Attach up to three files totaling 24,000 characters.');
      const parts = added.map(file => ({ kind: 'file', file }));
      if (thread === current) {
        fileError.hidden = true;
        editor.insert(parts, { point });
      } else {
        thread.draft.push(...parts);
        persist(thread);
      }
    } catch (error) {
      if (thread !== current) return;
      fileError.textContent = error.message;
      fileError.hidden = false;
      input.focus({ preventScroll: true });
    }
  }

  byId('new-chat').addEventListener('click', () => selectConversation(newConversation(), true));
  historyButton.addEventListener('click', () => showHistory(!panel.hasAttribute('data-history-open')));
  historyList.addEventListener('click', event => {
    const thread = saved[event.target.closest('button')?.dataset.conversation];
    if (thread) selectConversation(thread, true);
  });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !panel.hasAttribute('data-history-open')) return;
    showHistory(false);
    historyButton.focus();
    event.preventDefault();
  });
  byId('chat-live-insights').addEventListener('click', () => selectConversation(saved[insightId], true));
  byId('attach-file').addEventListener('click', () => filePicker.click());
  filePicker.addEventListener('change', () => {
    if (filePicker.files.length) void attachFiles([...filePicker.files]);
    filePicker.value = '';
  });
  panel.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  panel.addEventListener('drop', event => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    const point = input.contains(event.target) ? { x: event.clientX, y: event.clientY } : undefined;
    void attachFiles([...event.dataTransfer.files], point);
  });
  byId('chat-form').addEventListener('submit', event => {
    event.preventDefault();
    const { text, contexts, files } = draftContent(current.draft);
    send(text.trim(), { contexts, files, parts: current.draft });
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!sendButton.disabled) byId('chat-form').requestSubmit();
    }
  });
  suggestionsPanel.addEventListener('click', event => {
    const suggestion = event.target.closest('button');
    if (suggestion?.hasAttribute('data-transaction-suggestion')) {
      openTransaction();
      return;
    }
    const prompt = suggestion?.dataset.suggestion;
    if (!prompt) return;
    input.focus({ preventScroll: true });
    const { contexts, files } = draftContent(current.draft);
    send(prompt, { contexts, files, parts: [prompt, ...current.draft.filter(part => typeof part !== 'string')] });
  });
  document.addEventListener('copy', copySelectedUserMessage);
  transcript.addEventListener('click', event => {
    const link = event.target.closest('a[data-transaction-view]');
    if (link && !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      panel.dispatchEvent(new CustomEvent('salesroom:view-transactions', { detail: link.getAttribute('href') }));
      return;
    }
    const button = event.target.closest('button');
    if (!button) return;
    const { choice, reply, retry, copy } = button.dataset;
    if (choice || retry !== undefined) {
      input.focus({ preventScroll: true });
      if (retry !== undefined) {
        const { message, replyTo, files } = current.entries[Number(retry)].request;
        send(message, { replyTo, retryButton: button, files });
      } else {
        send(choice, { replyTo: reply });
      }
    }
    if (copy !== undefined) {
      const item = current.entries[Number(copy)];
      const message = item.parts?.map(part => typeof part === 'string' ? part : ` ${part.label} `).join('').trim();
      const summary = item.kind === 'insight' ? Object.values(insightText(item.insight)).join(' ')
        : [message || item.message, ...(item.parts ? [] : item.files ?? []),
          ...(item.parts ? [] : item.contexts?.map(context => context.label || context.question) ?? []),
          ...describeFilters(item.filters).map(part => part.label), ...reportSummaries(item)].filter(Boolean).join(' ');
      const deals = (item.report?.deals ?? []).map(deal =>
        `${deal.customer} · ${dealAmount(deal)} · ${deal.rep} · ${localDateTime(deal.date)}`);
      const text = [summary, ...deals].filter(Boolean).join('\n');
      navigator.clipboard.writeText(text).then(() => {
        status.textContent = 'Message copied.';
      }).catch(() => { status.textContent = 'Could not copy the message.'; });
    }
  });

  selectConversation(saved[getStored(sessionStorage, activeKey, null)] ?? newConversation());

  return {
    openTransaction,
    openInsights() {
      if (saved[insightId]) selectConversation(saved[insightId]);
    },
    attach(context, point) {
      const { text, contexts } = draftContent(current.draft);
      if (contexts.length < 4 && wireMessage(text.trim(), [...contexts, context]).length <= 500 &&
          !contexts.some(item => item.question === context.question && item.scope === context.scope)) {
        editor.insert([{ kind: 'component', context }], { point });
      } else {
        input.focus({ preventScroll: true });
      }
    },
    receiveInsights(insights) {
      const follow = followTail();
      const thread = saved[insightId] ?? newConversation(insightId);
      const seen = new Set(thread.entries.map(entry => entry.insight?.id));
      let added = 0;
      for (const insight of insights) {
        if (seen.has(insight.id)) continue;
        seen.add(insight.id);
        const entry = { kind: 'insight', insight };
        if (current !== thread) unseenInsights = true;
        addEntry(thread, entry);
        if (current !== thread && current.entries.length) addEntry(current, entry);
        added += 1;
      }
      if (added && current !== thread) {
        byId('chat-live-insights').hidden = false;
        status.textContent = 'New live insight.';
      }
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
      if (!bookmark?.anchor.isConnected) {
        scrollTail();
        return;
      }
      const offset = bookmark.anchor.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top;
      chatScroll.scrollTop += offset - bookmark.offset;
    },
  };
}
