import { api, byId, describeFilters, getStored, icon, localDateTime, money, safe } from './ui.js';
import { createReplyPreview, renderText, requestReply } from './chat-stream.js';
import { openChatHistory } from './chat-history.js';
import { componentChip, createComposer } from './chat-composer.js';
import { draftPayload, isTransactionSaving, mountTransaction, transactionObservation } from './transactions.ts';
import { maxChatMessageLength, maxFileCount, maxFileText, maxPastedText, textFileName, validChatFiles } from '../shared/chat-files.js';
import { conversationTitle, conversationTitlePrompt, previousReplyTopic, sandboxMutation } from '../shared/chat-conversation.js';
import { transactionViewFilters, transactionViewUrl } from '../shared/filters.ts';
import { mountTransactionCards, unmountTransactionCards } from './transaction-cards.tsx';
import { addTransactionPreviews, transactionViewLink } from './chat-transaction-preview.js';
import { chartNoteStorageKey, findChartNotes } from '../shared/chart-note-context.js';

const suggestions = ['Show me John’s deals', 'Deals over $20k', 'What is our total revenue?'];
const greetings = ['What can I help you with?', 'What would you like to look into?', 'What are you curious about?'];
const insightId = '00000000-0000-4000-8000-000000000001';
const clipboardAvailable = Boolean(navigator.clipboard);
const transcript = byId('chat-transcript');
const chatScroll = byId('chat-scroll');
const input = byId('chat-input');
const sendButton = byId('chat-send');
const suggestionsPanel = byId('chat-suggestions');
const previewFiles = 'Preview the attached files.';
const pasteLimitMessage = `Use up to ${maxFileCount} attachments, with no more than ${maxPastedText.toLocaleString('en-US')} characters of pasted text in total.`;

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

function pastedAttachment(text, files) {
  const names = new Set(files.map(file => file.name));
  let name = 'Pasted text.txt';
  for (let number = 2; names.has(name); number++) name = `Pasted text ${number}.txt`;
  const file = { name, text, pasted: true };
  return validChatFiles([...files, file]) ? { kind: 'file', file } : null;
}

function prepareMessage(message, contexts, files) {
  const request = wireMessage(message, contexts) || (files.length ? previewFiles : '');
  if (request.length <= maxChatMessageLength) return { request };
  const attachment = pastedAttachment(message, files);
  return { request: attachment ? previewFiles : '', attachment };
}

function insightText(insight) {
  const direction = insight.percent > 0 ? 'rose' : 'fell';
  const deal = money(insight.dealCents, insight.currency);
  const before = money(insight.beforeCents, insight.currency);
  const after = money(insight.afterCents, insight.currency);
  return {
    summary: `Average deal size in ${insight.region} ${direction} ${Math.abs(insight.percent)}%.`,
    detail: `${insight.currency} deals moved from ${before} to ${after} after a ${deal} sale to ${insight.customer}. The baseline included ${insight.sampleSize} recent deals in that region and currency.`,
    threshold: insight.thresholdPercent && `The change crossed the ${insight.thresholdPercent}% alert threshold.`,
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

function contextFor(target) {
  const source = target.closest('[data-chat-topic], [data-chat-deal]');
  if (!source || source.closest(':disabled')) return null;
  const { chatTopic, chatDeal, dealDate } = source.dataset;
  const label = source.getAttribute('aria-label') ?? source.textContent.trim();
  if (chatDeal !== undefined) return {
    question: 'Show transactions', scope: ` for ${label} on ${dealDate}`,
    label, icon: 'briefcase', ...(chatDeal && { transactionId: chatDeal }),
  };
  return {
    question: 'Tell me', scope: ` about ${chatTopic}`, label: label.length <= 72 ? label : chatTopic,
    icon: source.querySelector('[data-icon]')?.dataset.icon ?? 'help',
  };
}

function renderDeals(deals, order) {
  if (!deals?.length) return '';
  return `<ul class="reply-deals" aria-label="${order === 'smallest' ? 'Smallest deals' : order === 'largest' ? 'Largest deals' : 'Most recent deals'}">${deals.map(deal => `<li>
      <strong data-chat-deal="${safe(deal.id ?? '')}" data-deal-date="${safe(deal.date.slice(0, 10))}">${safe(deal.customer)}</strong>
      <span>${safe(dealAmount(deal))}</span>
      <small>${safe(deal.rep)} · ${safe(localDateTime(deal.date))}</small>
    </li>`).join('')}</ul>`;
}

function renderTransactionResults(item) {
  if (item.kind !== 'apply') return '';
  const deals = item.transactionPreview?.deals ?? item.report?.deals;
  const href = transactionViewUrl(item.filters ?? {});
  return `<div class="reply-transactions">
    ${renderDeals(deals, item.dealOrder)}
    <div class="reply-transaction-footer">${transactionViewLink(href, deals?.length ? 'View All' : 'View transactions')}</div>
  </div>`;
}

function renderChartNotes({ chartNotes }) {
  if (!chartNotes?.excerpts.length) return '';
  const remaining = chartNotes.total - chartNotes.excerpts.length;
  return `<section class="reply-chart-notes" aria-label="Chart notes">
    <h3>${icon('note')} Chart notes</h3>
    <ul>${chartNotes.excerpts.map(note => `<li><strong>${safe(note.label)}</strong>
      <small>${safe(note.details)}</small><p>${safe(note.text)}</p></li>`).join('')}</ul>
    ${remaining ? `<small>${remaining} more. Ask for a specific point or scope.</small>` : ''}
  </section>`;
}

function markup(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function mountAssistant() {
  const block = markup(`<article class="message agent-message" aria-busy="true">
    <div class="reply-thinking"><span>Thinking…</span></div>
    <details class="decision-trace" hidden>
      <summary class="ds-focus" data-chat-topic="decision traces"><span class="trace-label">Decision trace</span><span class="trace-chevron">${icon('chevron-right')}</span></summary>
      <div class="trace-body"><p class="trace-reason"></p><p class="trace-id" hidden>Trace ID <code></code></p></div>
    </details>
    <header class="reply-head" hidden><div class="confidence"><span></span><strong data-chat-topic="chat confidence">Julie</strong></div></header>
    <p class="interpretation-label" hidden>I’m reading this as</p><div class="reply-interpretation"></div>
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

function showInterpretation(block, { confidence, filters, interpretation, trace }) {
  setConfidence(block, confidence);
  block.querySelector('.reply-thinking').hidden = true;
  const disclosure = block.querySelector('.decision-trace');
  disclosure.hidden = !trace;
  if (trace) {
    const summary = disclosure.querySelector('.trace-label');
    const label = traceLabel(trace.durationMs);
    if (summary.textContent !== label) summary.textContent = label;
    const reason = disclosure.querySelector('.trace-reason');
    const text = `${trace.route} · ${trace.reason}`;
    if (reason.textContent !== text) reason.textContent = text;
    const traceId = disclosure.querySelector('.trace-id');
    traceId.hidden = !trace.id;
    if (trace.id) traceId.lastElementChild.textContent = trace.id;
  }
  const description = [...describeFilters(filters).map(part => part.label), ...(interpretation ?? [])];
  block.querySelector('.interpretation-label').hidden = !description.length;
  const summary = block.querySelector('.reply-interpretation');
  const content = description.length
    ? `<div class="interpretation">${description.map(part => `<span>${safe(part)}</span>`).join('')}</div>` : '';
  if (summary.innerHTML !== content) summary.innerHTML = content;
}

function paintReply(body, text, markdown, partial = false) {
  body.toggleAttribute('data-markdown', markdown);
  const rendered = body.hidden ? '' : renderText(text, markdown, partial);
  if (body.innerHTML !== rendered) body.innerHTML = rendered;
}

function settleAssistant(block, item, index, active, onTransactionChange, saveDraft, previewTransactions) {
  block.dataset.entryIndex = index;
  showInterpretation(block, item);
  const body = block.querySelector('.reply-text');
  const transactionForm = item.kind === 'tool' && item.tool === 'open_transaction_form';
  body.hidden = (transactionForm && (!item.draftPrompt || Boolean(item.status))) ||
    Boolean(item.sandboxPlan?.before || item.sandboxPlan?.status === 'review_undo');
  paintReply(body, item.draftPrompt ?? item.markdown ?? item.message, Boolean(item.markdown));
  const controls = block.querySelector('.reply-controls');
  unmountTransactionCards(controls);
  controls.innerHTML = `
    ${reportSummaries(item).map(summary => `<p class="reply-report">${safe(summary)}</p>`).join('')}
    ${renderTransactionResults(item)}
    ${item.salesBreakdown ? `<details class="reply-sales-breakdown">
      <summary class="ds-focus">Additional Breakdown</summary>
      <div data-markdown>${renderText(item.salesBreakdown, true)}</div>
    </details>` : ''}
    ${renderChartNotes(item)}
    ${item.relatedObservation ? `<p class="reply-observation">${safe(item.relatedObservation)}</p>` : ''}
    ${(item.notices ?? []).map(notice => `<p class="reply-report">${safe(notice.message)}</p>`).join('')}
    ${item.choices?.length ? `<div class="choices">
      ${item.choices.map(choice => `<button class="compact-choice ds-focus" type="button" ${active ? '' : 'disabled'}
        data-choice="${safe(choice)}" data-reply="${safe(item.turnId)}">${safe(choice)}</button>`).join('')}
    </div>` : ''}
  `;
  addTransactionPreviews(body, previewTransactions);
  mountTransactionCards(controls, item, index);
  if (transactionForm) {
    block.setAttribute('aria-label', 'Transaction form from Julie');
    block.dataset.transactionEntry = index;
    mountTransaction(controls, item, (state, observation, change) => {
      if (state) {
        body.hidden = true;
        body.replaceChildren();
      }
      onTransactionChange(state, observation, change);
    }, saveDraft);
  }
  const actions = block.querySelector('.message-actions');
  if (transactionForm || item.sandboxPlan) actions?.remove();
  else if (actions) {
    for (const button of actions.children) {
      if (button.dataset.copy !== undefined) button.dataset.copy = index;
    }
    actions.classList.remove('placeholder');
  }
  block.removeAttribute('aria-busy');
  block.removeAttribute('aria-live');
}

function mountMessage(item, index, latestChoice, onTransactionChange, saveDraft, previewTransactions) {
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
    const { summary, detail, threshold } = insightText(item.insight);
    return markup(`<article class="message insight-message" data-entry-index="${index}" aria-label="Live insight">
      <div class="insight-title">${icon('trend')}<span data-chat-topic="live insights">Live insight</span></div>
      <p><strong>${safe(summary)}</strong></p><p>${safe(detail)}${threshold ? ` ${safe(threshold)}` : ''}</p>
      <p><a class="chat-table-link ds-focus" data-transaction-view href="${safe(transactionViewUrl({ transactionId: item.insight.id }))}">View the triggering transaction</a></p>
      ${messageActions(index)}
    </article>`);
  }
  if (item.kind === 'failed') {
    return markup(`<article class="message error-message"><p>${safe(item.message)}</p>
      <button class="compact-choice ds-focus" type="button" data-retry="${index}">Retry</button>
    </article>`);
  }
  const block = mountAssistant();
  settleAssistant(block, item, index, item.turnId === latestChoice, onTransactionChange, saveDraft, previewTransactions);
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

export async function createChat({ applyChatFilters, previewTransactions }) {
  const panel = byId('assistant');
  const composer = input.closest('.composer');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const status = byId('chat-status');
  const historyButton = byId('toggle-chat-history');
  const historyList = byId('chat-history-list');
  const filePicker = byId('chat-files');
  const fileError = byId('chat-file-error');
  const draftError = byId('chat-draft-error');
  draftError.textContent = pasteLimitMessage;
  const historyError = document.createElement('p');
  historyError.id = 'chat-history-error';
  historyError.className = 'chat-file-error';
  historyError.setAttribute('role', 'alert');
  historyError.hidden = true;
  status.before(historyError);
  const history = await openChatHistory({
    createThread: newConversation,
    upgradeDraft,
    onSaved: thread => void updateHistoryTitle(thread),
    reportError(message) {
      historyError.textContent = message;
      historyError.hidden = !message;
    },
  });
  const { scope } = history;
  const saved = Object.fromEntries(history.threads.filter(thread => thread.entries.length || thread.draft.length)
    .map(thread => [thread.id, thread]));
  const running = new Map();
  const settlingSandbox = new Set();
  const untouchedTransactions = new WeakMap();
  let current;
  let bookmark = null;
  let unseenInsights = false;
  const requestedTitles = new WeakSet();

  function persist(thread) {
    if (untouchedTransactions.has(thread)) return;
    thread.updatedAt = Date.now();
    if (thread.entries.length || thread.draft.length) saved[thread.id] = thread;
    else delete saved[thread.id];
    void history.save(thread);
  }

  suggestionsPanel.innerHTML = `<button class="suggestion ds-focus" type="button" data-chat-topic="the transaction form" data-transaction-suggestion>I’d like to log a new transaction.</button>` + suggestions.map(prompt =>
    `<button class="suggestion ds-focus" type="button" data-chat-topic="chat suggestions" data-suggestion="${safe(prompt)}">${safe(prompt)}</button>`,
  ).join('');

  let tailFrame = 0;
  let tailPaused = false;
  let observedTop = chatScroll.scrollTop;
  const tailDistance = () => chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight;
  const followTail = () => !tailPaused && (Boolean(tailFrame) || tailDistance() < 70);

  function stopTailScroll() {
    cancelAnimationFrame(tailFrame);
    tailFrame = 0;
  }

  function scrollTail(animate = false) {
    if (!animate || reduceMotion.matches) {
      stopTailScroll();
      chatScroll.scrollTop = chatScroll.scrollHeight;
      observedTop = chatScroll.scrollTop;
      tailPaused = false;
      return;
    }
    if (tailFrame || tailDistance() < 1) return;
    let lastPosition = chatScroll.scrollTop;
    let lastTime = performance.now();
    function step(time) {
      tailFrame = 0;
      if (!chatScroll.clientHeight || chatScroll.scrollTop < lastPosition - 1) return;
      const distance = tailDistance();
      if (distance < 2 || reduceMotion.matches) {
        chatScroll.scrollTop = chatScroll.scrollHeight;
        return;
      }
      const elapsed = Math.max(1, Math.min(32, time - lastTime));
      chatScroll.scrollTop += Math.max(1, distance * (1 - Math.exp(-elapsed / 60)));
      lastPosition = chatScroll.scrollTop;
      observedTop = lastPosition;
      lastTime = time;
      tailFrame = requestAnimationFrame(step);
    }
    tailFrame = requestAnimationFrame(step);
  }

  chatScroll.addEventListener('wheel', event => {
    if (event.deltaY < 0 && chatScroll.scrollTop > 0) {
      tailPaused = true;
      stopTailScroll();
    }
  }, { passive: true });
  chatScroll.addEventListener('scroll', () => {
    const top = chatScroll.scrollTop;
    if (tailDistance() < 2) tailPaused = false;
    else if (top < observedTop - 1) {
      tailPaused = true;
      stopTailScroll();
    }
    observedTop = top;
  }, { passive: true });

  function showHistory(open) {
    panel.toggleAttribute('data-history-open', open);
    historyButton.setAttribute('aria-expanded', String(open));
  }

  function measureHistoryTitle(viewport) {
    const label = viewport.firstElementChild;
    const row = viewport.parentElement;
    if (viewport.clientWidth > 0 && label.offsetWidth > viewport.clientWidth) row.dataset.tooltip = label.textContent;
    else delete row.dataset.tooltip;
  }

  const historyTitleSizes = new ResizeObserver(entries => {
    for (const { target } of entries) measureHistoryTitle(target);
  });

  const needsTitle = thread => !thread.title && thread.id !== insightId && conversationTitlePrompt(thread.entries);

  async function updateHistoryTitle(thread) {
    if (requestedTitles.has(thread) || !needsTitle(thread)) return;
    requestedTitles.add(thread);
    const title = await history.title(thread.id);
    if (!title) return;
    thread.title = title;
    const viewport = historyList.querySelector(`[data-conversation="${CSS.escape(thread.id)}"] .chat-history-viewport`);
    if (!viewport) return;
    viewport.firstElementChild.textContent = title;
    measureHistoryTitle(viewport);
  }

  function renderHistory() {
    historyTitleSizes.disconnect();
    historyList.innerHTML = Object.values(saved).sort((a, b) => b.updatedAt - a.updatedAt).map(thread => {
      const title = thread.id === insightId ? 'Live insights' : thread.title || conversationTitle(thread.entries);
      return `<button type="button" class="chat-history-item ds-focus" data-chat-topic="conversation history" data-conversation="${safe(thread.id)}"
        ${thread.id === current?.id ? 'aria-current="true"' : ''} data-tooltip-side data-tooltip-hover-delay="800"><span class="chat-history-viewport"><span class="chat-history-title">${safe(title)}</span></span></button>`;
    }).join('') || '<p>No conversations yet</p>';
    for (const viewport of historyList.querySelectorAll('.chat-history-viewport')) historyTitleSizes.observe(viewport);
    historyButton.classList.toggle('has-insights', unseenInsights);
  }

  const editor = createComposer(input, {
    onChange(draft) {
      current.draft = draft;
      fileError.hidden = true;
      updateSendButton();
      persist(current);
    },
    pasteParts(text) {
      if (text.length <= maxChatMessageLength) return [text];
      const attachment = pastedAttachment(text, draftContent(current.draft).files);
      if (attachment) return [attachment];
      fileError.textContent = pasteLimitMessage;
      fileError.hidden = false;
      return [];
    },
  });

  function updateSendButton() {
    const { text, contexts, files } = draftContent(current.draft);
    const { request, attachment } = prepareMessage(text.trim(), contexts, files);
    const sending = running.has(current.id);
    const tooLong = attachment === null;
    draftError.hidden = !tooLong;
    input.setAttribute('aria-invalid', String(tooLong));
    sendButton.disabled = sending || !request;
    if (sending) sendButton.setAttribute('aria-busy', 'true');
    else sendButton.removeAttribute('aria-busy');
    for (const button of transcript.querySelectorAll('button[data-choice]')) {
      button.disabled = sending || button.dataset.reply !== current.latestChoice;
    }
    for (const button of transcript.querySelectorAll('button[data-sandbox-decision]')) {
      button.disabled = settlingSandbox.has(button.dataset.plan);
    }
  }

  function beginSavingTransactionDraft(thread) {
    if (!untouchedTransactions.delete(thread)) return false;
    if (thread === current) history.select(thread.id);
    return true;
  }

  function discardUntouchedTransaction() {
    const previous = untouchedTransactions.get(current);
    if (previous) selectConversation(previous);
    return Boolean(previous);
  }

  const saveDraft = thread => values => api('/api/chat/transactions', {
    ...values, scope, conversationId: thread.legacy ? undefined : thread.id,
  });

  function transactionChanged(thread) {
    return (state, observation, change) => onTransactionChange(thread, state, observation, change);
  }

  function onTransactionChange(thread, state, observation, change) {
    if (state === 'cancelled' && thread === current && discardUntouchedTransaction()) {
      return;
    }
    const startedDraft = beginSavingTransactionDraft(thread);
    if (state === 'saved') {
      const receipt = 'I saved the transaction.';
      const message = [receipt, observation].filter(Boolean).join(' ');
      addEntry(thread, { kind: 'note', message, ...(observation && { markdown: receipt + '\n\n' + observation }),
        ...(change && { sandboxPlan: { ...change, status: 'applied' } }) });
      if (thread === current) {
        status.textContent = message;
        scrollTail(true);
      }
    } else {
      persist(thread);
      if (startedDraft) renderHistory();
    }
    if (thread === current && state) input.focus({ preventScroll: true });
  }

  function selectConversation(thread, focus = false) {
    current = thread;
    upgradeDraft(thread);
    if (thread.id === insightId) {
      unseenInsights = false;
      byId('chat-live-insights').hidden = true;
    }
    if (!untouchedTransactions.has(thread)) history.select(thread.id);
    showHistory(false);
    fileError.hidden = true;
    status.textContent = '';
    editor.render(thread.draft);
    byId('chat-greeting').textContent = thread.greeting;
    panel.dataset.chatState = thread.entries.length ? 'conversation' : 'empty';
    unmountTransactionCards(transcript);
    transcript.replaceChildren();
    for (const [index, entry] of thread.entries.entries()) {
      if (entry) transcript.append(mountMessage(entry, index, thread.latestChoice, transactionChanged(thread), saveDraft(thread), previewTransactions));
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
      transcript.insertBefore(mountMessage(item, index, thread.latestChoice, transactionChanged(thread), saveDraft(thread), previewTransactions),
        running.get(thread.id) ?? null);
      panel.dataset.chatState = 'conversation';
    }
    renderHistory();
  }

  function emptyComposerTop() {
    return !reduceMotion.matches && panel.dataset.chatState === 'empty' && composer.getClientRects().length
      ? composer.getBoundingClientRect().top : null;
  }

  function animateComposerFrom(start) {
    if (start === null) return;
    const distance = start - composer.getBoundingClientRect().top;
    if (Math.abs(distance) > 1) {
      composer.animate([{ translate: `0 ${distance}px` }, { translate: '0 0' }],
        { duration: 260, easing: 'cubic-bezier(.2,.7,.25,1)' });
    }
  }

  function focusTransaction() {
    const form = transcript.querySelector('form.transaction-form');
    if (!form || !chatScroll.clientHeight) return;

    const viewport = chatScroll.getBoundingClientRect();
    const prompt = form.closest('[data-transaction-entry]').querySelector('.reply-text:not([hidden])');
    const offset = (prompt ?? form).getBoundingClientRect().top - viewport.top;
    const layoutOffset = offset * chatScroll.offsetHeight / viewport.height;
    stopTailScroll();
    chatScroll.scrollTo({ top: chatScroll.scrollTop + layoutOffset - 8, behavior: 'instant' });
    form.elements.customer.focus({ preventScroll: true });
    return form;
  }

  function openTransaction() {
    if (transcript.querySelector('form.transaction-form')) {
      focusTransaction();
      return;
    }
    const composerStart = emptyComposerTop();
    addEntry(current, { kind: 'tool', tool: 'open_transaction_form', message: 'Enter the deal details below.',
      values: { currency: 'USD' }, draftPrompt: 'Who is the client? You can tell me here or fill in the form below.' });
    const form = focusTransaction();
    if (reduceMotion.matches || !form) return;
    animateComposerFrom(composerStart);
    form.closest('[data-transaction-entry]').animate(
      [{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }],
      { duration: 240, easing: 'cubic-bezier(.2,.7,.25,1)' },
    );
  }

  function startTransactionDraft() {
    if (untouchedTransactions.has(current)) {
      focusTransaction();
      return;
    }
    const thread = newConversation();
    untouchedTransactions.set(thread, current);
    selectConversation(thread);
    openTransaction();
  }

  function attach(context, point) {
    const { contexts } = draftContent(current.draft);
    const duplicate = contexts.some(item => context.transactionId ? item.transactionId === context.transactionId
      : item.question === context.question && item.scope === context.scope);
    if (contexts.length < 4 && !duplicate) {
      editor.insert([{ kind: 'component', context }], { point });
    } else input.focus({ preventScroll: true });
  }

  function renderTransactionEntry(thread, index) {
    if (thread !== current) return;
    const block = transcript.querySelector(`[data-entry-index="${index}"]`);
    if (block) settleAssistant(block, thread.entries[index], index, false, transactionChanged(thread), saveDraft(thread), previewTransactions);
  }

  const undoFeedback = {
    undone: 'This change was already undone.',
    undo_stale: 'A later change prevents this undo. Open Transaction Change History to review the latest change.',
    undo_unavailable: 'This change is no longer available to undo.',
  };

  function reconcileUndo(thread, id, outcome, changes) {
    if (!undoFeedback[outcome]) return;
    const known = new Map((changes ?? []).map(change => [change.id, change.canUndo]));
    for (const [index, entry] of thread.entries.entries()) {
      const plan = entry?.sandboxPlan;
      if (plan?.id === id && plan.workspace && plan.status !== 'pending') {
        entry.sandboxPlan = { ...plan, status: outcome };
        delete entry.approvalId;
      } else if (outcome === 'undone' && entry?.status === 'saved' && entry.transaction?.id === id) {
        entry.status = 'undone';
      } else if (entry?.transactionChanges) {
        entry.transactionChanges = entry.transactionChanges.map(change => ({
          ...change, canUndo: change.id === id ? false : known.get(change.id) ?? change.canUndo,
        }));
      } else continue;
      renderTransactionEntry(thread, index);
    }
  }

  async function reviewSandbox(button) {
    const { plan: planId, sandboxDecision: decision } = button.dataset;
    const thread = current;
    const block = button.closest('.agent-message');
    const index = Number(block.dataset.entryIndex);
    const item = thread.entries[index];
    const eligible = decision === 'undo' ? ['applied', 'review_undo'].includes(item?.sandboxPlan?.status) ||
      item?.transactionChanges?.some(change => change.id === planId && change.canUndo) : item?.sandboxPlan?.status === 'pending';
    if (!eligible || settlingSandbox.has(planId)) return;
    settlingSandbox.add(planId);
    updateSendButton();
    block.setAttribute('aria-busy', 'true');
    const request = { scope, planId, decision, conversationId: thread.legacy ? undefined : thread.id };
    try {
      const { plan, transactionChanges } = await api('/api/chat/transaction-change', request);
      if (item.transactionChanges) item.transactionChanges = transactionChanges;
      else item.sandboxPlan = plan;
      delete item.approvalId;
      if (decision === 'undo') reconcileUndo(thread, planId, plan.status, transactionChanges);
      else renderTransactionEntry(thread, index);
      persist(thread);
      if (thread === current) {
        status.textContent = plan.status === 'undone' && !plan.alreadyUndone ? 'Change undone.' :
          undoFeedback[plan.status] ?? `Transaction change ${plan.status}.`;
        input.focus({ preventScroll: true });
      }
    } catch (error) {
      let messageText = error.message;
      if (decision === 'undo') {
        const checked = await api('/api/chat/transaction-change', { ...request, decision: 'check' }).catch(() => null);
        if (checked && undoFeedback[checked.status]) {
          if (item.sandboxPlan && checked.status === 'undone') item.sandboxPlan.alreadyUndone = true;
          reconcileUndo(thread, planId, checked.status);
          persist(thread);
          if (thread === current) status.textContent = undoFeedback[checked.status];
          return;
        }
        messageText = checked?.status === 'applied' ? 'The change is still in place. You can try undo again.' :
          'I couldn’t verify whether the undo applied. Reload to check its status.';
      }
      if (block.isConnected) {
        const message = button.closest('li, section')?.querySelector('.sandbox-error');
        if (message) {
          message.textContent = messageText;
          message.hidden = false;
        }
      }
    } finally {
      settlingSandbox.delete(planId);
      block.removeAttribute('aria-busy');
      updateSendButton();
    }
  }

  async function send(message, { replyTo, retryButton, contexts = [], files = [], parts, retryTransactionIds, retryChartPoints } = {}) {
    const thread = current;
    const transactionIds = retryTransactionIds ?? (sandboxMutation(message) ? contexts.map(item => item.transactionId).filter(Boolean) : []);
    const { request, attachment } = prepareMessage(message, transactionIds.length ? [] : contexts, files);
    if (running.has(thread.id) || !request.trim()) return;
    if (attachment) {
      message = '';
      files = [...files, attachment.file];
      parts = [...(parts ?? []).filter(part => typeof part !== 'string'), attachment];
    }
    beginSavingTransactionDraft(thread);
    const composerStart = emptyComposerTop();
    const chartPoints = retryChartPoints ?? contexts.map(item => item.chartPoint).filter(Boolean);
    const chartNotes = !replyTo && !files.length && !transactionIds.length ?
      findChartNotes(getStored(localStorage, chartNoteStorageKey, {}), request, chartPoints) : undefined;
    const draftIndex = !replyTo && !files.length && !transactionIds.length
      ? thread.entries.findLastIndex(entry => entry?.tool === 'open_transaction_form' && !entry.status) : -1;
    const draft = thread.entries[draftIndex];
    const transactionDraft = draft ? { currency: 'USD', ...draft.values } : null;
    const draftAttemptId = draft?.attempt?.payload === draftPayload(transactionDraft) ? draft.attempt.id : undefined;
    const approvalId = thread.entries.findLast(entry => entry && entry.kind !== 'user')?.approvalId;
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
    stopTailScroll();
    observedTop = chatScroll.scrollTop;
    tailPaused = false;
    scrollTail(true);
    animateComposerFrom(composerStart);
    const preview = createReplyPreview({
      paint(text, markdown, partial) {
        const follow = thread === current && followTail();
        paintReply(block.querySelector('.reply-text'), text, markdown, partial);
        if (follow) scrollTail(true);
      },
      metadata(interpretation) {
        const follow = thread === current && followTail();
        showInterpretation(block, interpretation);
        if (interpretation.tool === 'open_transaction_form' || interpretation.sandboxPlan) block.querySelector('.reply-text').hidden = true;
        if (follow) scrollTail(true);
      },
    });

    try {
      const response = await requestReply({
        scope, message: request, replyTo, files, conversationId: thread.legacy ? undefined : thread.id,
        previousTopic: previousReplyTopic(thread.entries), transactionIds, chartNotes, transactionDraft, approvalId, draftAttemptId,
      }, preview.receive);
      if (response.kind === 'tool' && thread.entries.some(entry => entry?.kind === 'tool' && !entry.status)) {
        response.kind = 'note';
        response.message = 'Your transaction form is already open.';
        if (response.trace) response.trace.reason = 'Julie kept your existing form open.';
      }
      await preview.finish(response);
      const follow = thread === current && followTail();
      if (response.savedDraft && draft && !draft.status) {
        const { transaction, observation } = response.savedDraft;
        draft.status = 'saved';
        draft.transaction = transaction;
        delete draft.attempt;
        delete draft.values;
        delete draft.approvalId;
        const summary = observation && transactionObservation(transaction, observation);
        if (summary) response.markdown = response.message + '\n\n' + summary;
        delete response.savedDraft;
        if (thread === current) {
          const old = transcript.querySelector(`[data-transaction-entry="${draftIndex}"]`);
          old?.replaceWith(mountMessage(draft, draftIndex, thread.latestChoice, transactionChanged(thread), saveDraft(thread), previewTransactions));
        }
      }
      if (response.settledApprovalId) {
        const planIndex = thread.entries.findLastIndex(entry => entry?.approvalId === response.settledApprovalId && entry.sandboxPlan);
        if (planIndex !== -1) {
          const previous = thread.entries[planIndex];
          previous.sandboxPlan = response.sandboxPlan ?? { ...previous.sandboxPlan, status: 'cancelled' };
          previous.hideUndo = Boolean(response.sandboxPlan);
          delete previous.approvalId;
          if (thread === current) {
            const old = transcript.querySelector(`[data-entry-index="${planIndex}"]`);
            if (old) {
              unmountTransactionCards(old);
              old.replaceWith(mountMessage(previous, planIndex, thread.latestChoice, transactionChanged(thread), saveDraft(thread), previewTransactions));
            }
          }
        }
        const plan = response.sandboxPlan;
        if (plan && undoFeedback[plan.status]) reconcileUndo(thread, plan.id, plan.status);
      }
      if (response.draftUpdate && draft && !draft.status) {
        const form = thread === current ? transcript.querySelector(`[data-transaction-entry="${draftIndex}"] form`) : null;
        if (!form?.hasAttribute('aria-busy')) {
          const values = { currency: 'USD', ...draft.values };
          const patch = Object.fromEntries(Object.entries(response.draftUpdate)
            .filter(([field]) => (values[field] ?? '') === (transactionDraft[field] ?? '')));
          draft.values = { ...values, ...patch };
          form?.dispatchEvent(new CustomEvent('salesroom:transaction-draft', { detail: patch }));
        }
      }
      if (response.presentDraft && draft && !draft.status && !isTransactionSaving(draft)) {
        Object.assign(response, {
          kind: 'tool', tool: 'open_transaction_form', values: draft.values,
          attempt: response.approvalId ? { id: response.approvalId, payload: draftPayload(transactionDraft) } : draft.attempt,
          draftPrompt: response.message,
        });
        thread.entries[draftIndex] = { ...draft, status: 'moved', values: undefined, attempt: undefined, approvalId: undefined };
        if (thread === current) {
          const old = transcript.querySelector(`[data-transaction-entry="${draftIndex}"]`);
          old?.replaceWith(mountMessage(thread.entries[draftIndex], draftIndex, thread.latestChoice, transactionChanged(thread), saveDraft(thread), previewTransactions));
        }
      }
      const index = thread.entries.push(response) - 1;
      running.delete(thread.id);
      if (response.choices?.length) thread.latestChoice = response.turnId;
      else if (response.turnId || response.message === 'Kept your current filters.') thread.latestChoice = null;
      persist(thread);
      if (thread === current) {
        settleAssistant(block, response, index, true, transactionChanged(thread), saveDraft(thread), previewTransactions);
        if (response.presentDraft) {
          stopTailScroll();
          requestAnimationFrame(() => {
            if (thread !== current || !block.isConnected) return;
            chatScroll.scrollTo({ top: chatScroll.scrollHeight, behavior: reduceMotion.matches ? 'instant' : 'smooth' });
          });
        } else if (follow) scrollTail(true);
        status.textContent = [response.confidence && confidenceLabel(response.confidence),
          response.interpretation?.join('. '), ...describeFilters(response.filters).map(part => part.label), response.message, ...reportSummaries(response), response.relatedObservation, ...(response.notices ?? []).map(notice => notice.message)]
          .filter(Boolean).join('. ');
        if (response.kind === 'apply') {
          await waitForPaint();
          if (thread === current && applyChatFilters(response.filters)) {
            panel.dispatchEvent(new CustomEvent('salesroom:chat-filtered', {
              detail: { conversationId: thread.id, index, filters: response.filters },
            }));
          }
        }
        if (!response.presentDraft && response.kind === 'tool' && !thread.draft.length) focusTransaction();
      }
    } catch {
      const follow = thread === current && followTail();
      preview.stop();
      unmountTransactionCards(block);
      block.remove();
      running.delete(thread.id);
      addEntry(thread, { kind: 'failed', message: 'Couldn’t reach Julie.', request: { message: request, replyTo, files, transactionIds, chartPoints } });
      if (thread === current) {
        if (follow) scrollTail(true);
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
      if (!validChatFiles([...files, ...added])) throw new Error('Use up to three attachments. Uploaded files can total 24,000 characters.');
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
    if (event.detail === 3) {
      const bubble = event.target.closest('.user-message > p');
      if (bubble) window.getSelection()?.selectAllChildren(bubble);
    }
    const link = event.target.closest('a[href]');
    if (link?.origin === location.origin && link.pathname === '/' && transactionViewFilters(link.search) &&
        !event.defaultPrevented && !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
        !link.hasAttribute('download') && (!link.target || link.target === '_self')) {
      event.preventDefault();
      const message = link.closest('[data-entry-index]');
      panel.dispatchEvent(new CustomEvent('salesroom:view-transactions', { detail: {
        path: link.pathname + link.search + link.hash,
        ...(message && { reply: { conversationId: current.id, index: Number(message.dataset.entryIndex) } }),
      } }));
      return;
    }
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.sandboxDecision) {
      void reviewSandbox(button);
      return;
    }
    if (button.dataset.sandboxMatch) {
      const [entry, choice] = button.dataset.sandboxMatch.split(':').map(Number);
      const row = current.entries[entry]?.sandboxMatches?.[choice];
      if (row) attach({ question: 'Show transactions', scope: ` on ${row.date.slice(0, 10)} for ${row.customer}`,
        label: row.customer, icon: 'briefcase', transactionId: row.id });
      return;
    }
    const { choice, reply, retry, copy } = button.dataset;
    if (choice || retry !== undefined) {
      input.focus({ preventScroll: true });
      if (retry !== undefined) {
        const { message, replyTo, files, transactionIds, chartPoints } = current.entries[Number(retry)].request;
        send(message, { replyTo, retryButton: button, files, retryTransactionIds: transactionIds, retryChartPoints: chartPoints });
      } else {
        send(choice, { replyTo: reply });
      }
    }
    if (copy !== undefined) {
      const item = current.entries[Number(copy)];
      const message = item.parts?.map(part => typeof part === 'string' ? part : ` ${part.label} `).join('').trim();
      const reply = item.kind === 'insight' ? Object.values(insightText(item.insight)).filter(Boolean).join(' ')
        : item.markdown ?? (message || item.message);
      const attachments = item.parts ? [] : [...item.files ?? [], ...(item.contexts ?? []).map(context => context.label || context.question)];
      const scope = [...describeFilters(item.filters).map(part => part.label), ...item.interpretation ?? []].join(' · ');
      const notes = (item.chartNotes?.excerpts ?? []).map(note => [note.label, note.details, note.text].filter(Boolean).join(' · '));
      const deals = (item.transactionPreview?.deals ?? item.report?.deals ?? []).map(deal =>
        `${deal.customer} · ${dealAmount(deal)} · ${deal.rep} · ${localDateTime(deal.date)}`);
      const text = [
        reply, attachments.join(' '), scope, reportSummaries(item).join('\n'), deals.join('\n'),
        item.kind === 'apply' && `[View Transactions](${transactionViewUrl(item.filters ?? {})})`,
        item.salesBreakdown && `### Additional Breakdown\n\n${item.salesBreakdown}`, notes.join('\n'),
        item.relatedObservation, ...(item.notices ?? []).map(notice => notice.message), ...(item.choices ?? []),
      ].filter(Boolean).join('\n\n');
      navigator.clipboard.writeText(text).then(() => {
        status.textContent = 'Message copied.';
      }).catch(() => { status.textContent = 'Could not copy the message.'; });
    }
  });

  selectConversation(saved[history.active] ?? newConversation());
  void (async () => {
    const recent = Object.values(saved).sort((a, b) => b.updatedAt - a.updatedAt).filter(needsTitle).slice(0, 3);
    for (const thread of recent) await updateHistoryTitle(thread);
  })();

  function threadForReply(reply) {
    if (!reply || !Number.isInteger(reply.index) || reply.index < 0) return null;
    const thread = current.id === reply.conversationId ? current : saved[reply.conversationId];
    const entry = thread?.entries?.[reply.index];
    return entry && entry.kind !== 'user' && entry.kind !== 'failed' ? thread : null;
  }

  return {
    startTransactionDraft,
    discardUntouchedTransaction,
    contextFor,
    openInsights() {
      if (saved[insightId]) selectConversation(saved[insightId]);
    },
    attach,
    receiveInsights(insights, live) {
      const follow = followTail();
      const thread = saved[insightId] ?? newConversation(insightId);
      const seen = new Set(thread.entries.map(entry => entry.insight?.id));
      let added = 0;
      for (const insight of insights) {
        if (seen.has(insight.id)) continue;
        seen.add(insight.id);
        const entry = { kind: 'insight', insight };
        const submittedHere = live && current !== thread && Object.values(saved).some(conversation =>
          conversation.entries.some(message => message?.attempt?.id === insight.id || message?.transaction?.id === insight.id));
        if (live && current !== thread) unseenInsights = true;
        addEntry(thread, entry);
        if (live && current !== thread && !submittedHere) addEntry(current, entry);
        added += 1;
      }
      if (added && live && current !== thread) {
        byId('chat-live-insights').hidden = false;
        status.textContent = 'New live insight.';
      }
      if (follow) scrollTail();
      return live ? added : 0;
    },
    hasReply: reply => Boolean(threadForReply(reply)),
    get chatReturnUsed() { return history.chatReturnUsed; },
    markChatReturnUsed: () => history.markChatReturnUsed(),
    focusReply(reply) {
      const thread = threadForReply(reply);
      if (!thread) return;
      if (current !== thread) selectConversation(thread);
      const message = transcript.querySelector(`[data-entry-index="${reply.index}"]`);
      if (!message) return;
      stopTailScroll();
      tailPaused = true;
      message.tabIndex = -1;
      message.focus({ preventScroll: true });
      message.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'instant' : 'smooth' });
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
