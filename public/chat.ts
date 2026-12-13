import { api, requireElement, describeFilters, getStored, icon, localDateTime, money, safe } from './ui.ts';
import { createReplyPreview, renderText, requestReply, type ReplyTrace, type StreamMetadata } from './chat-stream.ts';
import { mountChatSuggestions, mountConversationHistory } from './chat-navigation.tsx';
import { openChatHistory } from './chat-history.ts';
import { createComposer, type ChatDraftPart, type ChatContext } from './chat-composer.ts';
import { draftPayload, isTransactionSaving, mountTransaction, unmountTransactionForms, transactionObservation, type Draft, type SaleFields, type SaveDraft } from './transactions.tsx';
import { maxChatMessageLength, maxFileCount, maxFileText, maxPastedText, textFileName, validChatFiles, type ChatFile } from '../shared/chat-files.ts';
import { conversationTitle, conversationTitlePrompt, previousReplyTopic, sandboxMutation } from '../shared/chat-conversation.ts';
import { transactionViewFilters, transactionViewUrl } from '../shared/filters.ts';
import { mountTransactionCards, unmountTransactionCards, type TransactionCardsItem, type ChangePlan, type JournalEntry } from './transaction-cards.tsx';
import { addTransactionPreviews, unmountTransactionPreviews } from './chat-transaction-preview.tsx';
import { dealAmount, mountReplyControls, reportSummaries, unmountReplyControls, type ReplyControls } from './chat-reply-controls.tsx';
import { activityScopeText } from './chat-activity.ts';
import { chartNoteStorageKey, findChartNotes } from '../shared/chart-note-context.ts';
import { mountAssistant, mountUserMessage, mountInsightMessage, mountFailedMessage, unmountMessageFrame } from './chat-message.tsx';

import type { Transaction } from '../shared/money.ts';
import type { detectDrift, TransactionObservation } from '../server/sales.ts';
import type { createDashboard } from './dashboard.ts';

type Insight = NonNullable<ReturnType<typeof detectDrift>>;
type ReplyPosition = { conversationId: string; index: number };
type Point = { x: number; y: number };
type RequestContext = { message: string; replyTo?: string; files?: ChatFile[]; transactionIds?: string[]; chartPoints?: string[] };
type SendOptions = {
  replyTo?: string; retryButton?: HTMLButtonElement; contexts?: ChatContext[]; files?: ChatFile[]; parts?: ChatDraftPart[];
  retryTransactionIds?: string[]; retryChartPoints?: string[];
};
type Interpretation = Pick<StreamMetadata, 'confidence' | 'filters' | 'interpretation' | 'trace'>;
type ChatEntry = Draft & ReplyControls & TransactionCardsItem & Interpretation & {
  message?: string; markdown?: string; salesBreakdown?: string; tool?: string; topic?: string; draftPrompt?: string; reasonCode?: string;
  insight?: Insight; files?: string[]; contexts?: ChatContext[]; parts?: Array<string | { label: string; icon?: string }>;
  request?: RequestContext;
};
type ChatReply = ChatEntry & {
  message: string; savedDraft?: { transaction: Transaction; observation?: TransactionObservation };
  draftUpdate?: Partial<SaleFields>; presentDraft?: boolean; settledApprovalId?: string;
};
type Thread = {
  id: string; greeting: string; entries: Array<ChatEntry | null>; draft: ChatDraftPart[];
  latestChoice: string | null; updatedAt: number; revision?: number; title?: string; legacy?: boolean;
  contexts?: ChatContext[]; files?: ChatFile[];
};
type Dashboard = Pick<ReturnType<typeof createDashboard>, 'applyChatFilters' | 'previewTransactions'>;
type TransactionChanged = Parameters<typeof mountTransaction>[2];
type PreviewTransactions = Dashboard['previewTransactions'];

const suggestions = ['Show me John’s deals', 'Deals over $20k', 'What is our total revenue?'];
const greetings = ['What can I help you with?', 'What would you like to look into?', 'What are you curious about?'];
const insightId = '00000000-0000-4000-8000-000000000001';
const transcript = requireElement('#chat-transcript');
const chatScroll = requireElement('#chat-scroll');
const input = requireElement('#chat-input');
const sendButton = requireElement<HTMLButtonElement>('#chat-send');
const suggestionsPanel = requireElement('#chat-suggestions');
const previewFiles = 'Preview the attached files.';
const pasteLimitMessage = `Use up to ${maxFileCount} attachments, with no more than ${maxPastedText.toLocaleString('en-US')} characters of pasted text in total.`;

const visiblePart = (part: ChatDraftPart) => typeof part === 'string' ? part : part.kind === 'file'
  ? { label: part.file.name, icon: 'file' }
  : { label: part.context.label || part.context.question, icon: part.context.icon };

function draftContent(draft: readonly ChatDraftPart[]) {
  const contexts: ChatContext[] = [];
  const files: ChatFile[] = [];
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

function wireMessage(message: string, contexts: readonly ChatContext[]) {
  if (!contexts.length) return message;
  const scopes = [...new Set(contexts.map(item => item.scope?.trim()).filter(Boolean))];
  const text = message.replace(/\s+\b(?:in|from|by|for|about|across|on|with)$/i, '');
  return [text || contexts[0].question, scopes.join(' and ')].filter(Boolean).join(' ');
}

function pastedAttachment(text: string, files: readonly ChatFile[]) {
  const names = new Set(files.map(file => file.name));
  let name = 'Pasted text.txt';
  for (let number = 2; names.has(name); number++) name = `Pasted text ${number}.txt`;
  const file = { name, text, pasted: true };
  return validChatFiles([...files, file]) ? { kind: 'file' as const, file } : null;
}

function prepareMessage(message: string, contexts: ChatContext[], files: ChatFile[]) {
  const request = wireMessage(message, contexts) || (files.length ? previewFiles : '');
  if (request.length <= maxChatMessageLength) return { request };
  const attachment = pastedAttachment(message, files);
  return { request: attachment ? previewFiles : '', attachment };
}

function insightText(insight: Insight) {
  const direction = insight.percent > 0 ? 'rose' : 'fell';
  const deal = money(insight.dealCents, insight.currency);
  const before = money(insight.beforeCents ?? 0, insight.currency);
  const after = money(insight.afterCents, insight.currency);
  return {
    summary: `Average deal size in ${insight.region} ${direction} ${Math.abs(insight.percent)}%.`,
    detail: `${insight.currency} deals moved from ${before} to ${after} after a ${deal} sale to ${insight.customer}. The baseline included ${insight.sampleSize} recent deals in that region and currency.`,
    threshold: insight.thresholdPercent && `The change crossed the ${insight.thresholdPercent}% alert threshold.`,
  };
}

function copySelectedUserMessage(event: ClipboardEvent) {
  const selection = window.getSelection();
  if (!event.clipboardData || selection?.rangeCount !== 1 || selection.isCollapsed) return;
  const displayed = selection.toString();
  if (!/^\n|\n$/.test(displayed)) return;

  const range = selection.getRangeAt(0);
  const { startContainer, endContainer } = range;
  const bubbleAt = (node: Node) => (node instanceof Element ? node : node.parentElement)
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

function confidenceLabel(level?: string) {
  return level === 'Confirmed' ? 'Confirmed' : level ? `${level} confidence` : 'Julie';
}

function contextFor(target: Element): ChatContext | null {
  const source = target.closest<HTMLElement>('[data-chat-topic], [data-chat-deal]');
  if (!source || source.closest(':disabled')) return null;
  const { chatTopic, chatDeal, dealDate } = source.dataset;
  const label = source.getAttribute('aria-label') ?? (source.textContent ?? '').trim();
  if (chatDeal !== undefined) return {
    question: 'Show transactions', scope: ` for ${label} on ${dealDate}`,
    label, icon: 'briefcase', ...(chatDeal && { transactionId: chatDeal }),
  };
  return {
    question: 'Tell me', scope: ` about ${chatTopic}`, label: label.length <= 72 ? label : chatTopic,
    icon: source.querySelector<HTMLElement>('[data-icon]')?.dataset.icon ?? 'help',
  };
}

function setConfidence(block: HTMLElement, level?: string) {
  const status = requireElement('.confidence', block);
  requireElement('.reply-head', block).hidden = !level;
  status.dataset.level = level?.toLowerCase() || 'ready';
  requireElement('strong', status).textContent = confidenceLabel(level);
}

function traceDuration(durationMs?: number) {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) return '';
  if (durationMs === 0) return '<1 ms';
  return durationMs < 1000 ? `${durationMs} ms` : `${Math.round(durationMs / 100) / 10} s`;
}

function showInterpretation(block: HTMLElement, { confidence, filters, interpretation, trace }: Interpretation) {
  setConfidence(block, confidence);
  requireElement('.reply-thinking', block).hidden = true;
  const disclosure = requireElement('.decision-trace', block);
  const scopes = trace ? activityScopeText(interpretation) : [];
  const steps = Array.isArray(trace?.steps) ? trace.steps.filter(step => typeof step === 'string' && step.trim()) : [];
  const approach = typeof trace?.approach === 'string' ? trace.approach.trim() : '';
  const traceId = trace?.id;
  const duration = traceDuration(trace?.durationMs);
  const hasDetails = Boolean(scopes.length || steps.length || approach || traceId);
  disclosure.hidden = !hasDetails;
  const timing = requireElement('.reply-timing', block);
  timing.hidden = hasDetails || !duration;
  const timingLabel = duration ? `Thought for ${duration}` : '';
  if (timing.textContent !== timingLabel) timing.textContent = timingLabel;
  if (hasDetails) {
    const summary = requireElement('.trace-label', disclosure);
    const label = timingLabel || 'Activity';
    if (summary.textContent !== label) summary.textContent = label;
    const scope = requireElement('.trace-scope', disclosure);
    scope.hidden = !scopes.length;
    const scopeText = requireElement('.trace-scope-text', scope);
    const scopeMarkup = scopes.map(text => `<p>${safe(text)}${/[.!?]$/.test(text) ? '' : '.'}</p>`).join('');
    if (scopeText.innerHTML !== scopeMarkup) scopeText.innerHTML = scopeMarkup;
    const activity = requireElement('.trace-actions', disclosure);
    activity.hidden = !steps.length && !approach;
    const publicSummary = requireElement('.trace-approach', activity);
    publicSummary.hidden = !approach;
    if (publicSummary.textContent !== approach) publicSummary.textContent = approach;
    const activityList = requireElement('.trace-steps', activity);
    activityList.hidden = !steps.length;
    const activityMarkup = steps.map(step => `<li>${safe(step)}</li>`).join('');
    if (activityList.innerHTML !== activityMarkup) activityList.innerHTML = activityMarkup;
    const id = requireElement('.trace-id', disclosure);
    id.hidden = !traceId;
    if (traceId) requireElement('code', id).textContent = traceId;
  }
  const description = [...describeFilters(filters).map(part => part.label), ...(!trace ? interpretation ?? [] : [])];
  requireElement('.interpretation-label', block).hidden = !description.length;
  const summary = requireElement('.reply-interpretation', block);
  const content = description.length
    ? `<div class="interpretation">${description.map(part => `<span>${safe(part)}</span>`).join('')}</div>` : '';
  if (summary.innerHTML !== content) summary.innerHTML = content;
}

function paintReply(body: HTMLElement, text: string, markdown: boolean, partial = false) {
  body.toggleAttribute('data-markdown', markdown);
  const rendered = body.hidden ? '' : renderText(text, markdown, partial);
  if (body.innerHTML !== rendered) {
    unmountTransactionPreviews(body);
    body.innerHTML = rendered;
  }
}

function settleAssistant(
  block: HTMLElement, item: ChatEntry, index: number, active: boolean, onTransactionChange: TransactionChanged,
  saveDraft: SaveDraft, previewTransactions: PreviewTransactions,
) {
  block.dataset.entryIndex = String(index);
  showInterpretation(block, item);
  const body = requireElement('.reply-text', block);
  const transactionForm = item.kind === 'tool' && item.tool === 'open_transaction_form';
  body.hidden = (transactionForm && (!item.draftPrompt || Boolean(item.status))) ||
    Boolean(item.sandboxPlan?.before || item.sandboxPlan?.status === 'review_undo');
  const legacyFollowUp = item.kind === 'note' && !item.reasonCode && !item.topic && item.trace?.route === 'Conversation follow-up';
  const markdown = item.markdown ?? (legacyFollowUp ? item.message : undefined);
  const text = [item.draftPrompt ?? markdown ?? item.message, item.salesBreakdown].filter(Boolean).join('\n\n');
  paintReply(body, text, Boolean(markdown || item.salesBreakdown));
  const controls = requireElement('.reply-controls', block);
  unmountTransactionCards(controls);
  unmountTransactionForms(controls);
  unmountReplyControls(controls);
  controls.replaceChildren();
  if (!transactionForm) mountReplyControls(controls, item, active);
  addTransactionPreviews(body, previewTransactions);
  mountTransactionCards(controls, item, index);
  if (transactionForm) {
    block.setAttribute('aria-label', 'Transaction form from Julie');
    block.dataset.transactionEntry = String(index);
    mountTransaction(controls, item, (state, observation, change) => {
      if (state) {
        body.hidden = true;
        body.replaceChildren();
      }
      onTransactionChange(state, observation, change);
    }, saveDraft);
  }
  const actions = block.querySelector('.message-actions');
  if (actions instanceof HTMLElement && (transactionForm || item.sandboxPlan)) actions.style.display = 'none';
  else if (actions) {
    for (const button of actions.querySelectorAll<HTMLButtonElement>('[data-copy]')) button.dataset.copy = String(index);
    actions.classList.remove('placeholder');
  }
  block.removeAttribute('aria-busy');
  block.removeAttribute('aria-live');
}

function mountMessage(
  item: ChatEntry, index: number, latestChoice: string | null, onTransactionChange: TransactionChanged,
  saveDraft: SaveDraft, previewTransactions: PreviewTransactions,
) {
  if (item.kind === 'user') {
    const parts = item.parts ?? [
      ...(item.contexts ?? []).map(context => ({ label: context.label || context.question, icon: context.icon })),
      ...(item.files ?? []).map(name => ({ label: name, icon: 'file' })),
      item.message || '',
    ];
    return mountUserMessage(parts, index);
  }
  if (item.kind === 'insight' && item.insight) {
    return mountInsightMessage(insightText(item.insight), transactionViewUrl({ transactionId: item.insight.id }), index);
  }
  if (item.kind === 'failed') return mountFailedMessage(item.message, index);
  const block = mountAssistant();
  settleAssistant(block, item, index, item.turnId === latestChoice, onTransactionChange, saveDraft, previewTransactions);
  return block;
}

function unmountMessage(block: HTMLElement) {
  unmountTransactionPreviews(block);
  unmountReplyControls(block);
  unmountTransactionCards(block);
  unmountTransactionForms(block);
  unmountMessageFrame(block);
}

function waitForPaint() {
  return new Promise<void>(resolve => {
    if (document.visibilityState !== 'visible') return resolve();
    const timeout = setTimeout(resolve, 150);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timeout);
      resolve();
    }));
  });
}

function newConversation(id: string = crypto.randomUUID()): Thread {
  const greeting = greetings[Math.floor(Math.random() * greetings.length)];
  return { id, greeting, entries: [], draft: [], latestChoice: null, updatedAt: 0 };
}

function upgradeDraft(thread: Thread) {
  if (Array.isArray(thread.draft)) return;
  const draft: ChatDraftPart[] = [
    ...(thread.contexts ?? []).map(context => ({ kind: 'component' as const, context })),
    ...(thread.files ?? []).map(file => ({ kind: 'file' as const, file })),
    thread.draft || '',
  ];
  thread.draft = draft.filter(Boolean);
  delete thread.contexts;
  delete thread.files;
}

export async function createChat({ applyChatFilters, previewTransactions }: Dashboard) {
  const panel = requireElement('#assistant');
  const composer = requireElement('.composer:has(#chat-input)');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const status = requireElement('#chat-status');
  const historyButton = requireElement('#toggle-chat-history');
  const historyScroll = requireElement('.chat-history-scroll');
  const historyList = requireElement('#chat-history-list');
  function updateHistoryFade() {
    const { clientHeight, scrollHeight, scrollTop } = historyScroll;
    historyScroll.toggleAttribute('data-clipped-top', clientHeight > 0 && scrollTop > 1);
    historyScroll.toggleAttribute('data-clipped-bottom', clientHeight > 0 && scrollHeight - scrollTop - clientHeight > 1);
  }
  const historyResize = new ResizeObserver(updateHistoryFade);
  historyResize.observe(historyScroll);
  historyResize.observe(historyList);
  let historyIdleTimer: number | undefined;
  historyScroll.addEventListener('scroll', () => {
    updateHistoryFade();
    historyScroll.setAttribute('data-scrolling', '');
    window.clearTimeout(historyIdleTimer);
    historyIdleTimer = window.setTimeout(() => historyScroll.removeAttribute('data-scrolling'), 700);
  }, { passive: true });
  const filePicker = requireElement<HTMLInputElement>('#chat-files');
  const fileError = requireElement('#chat-file-error');
  const draftError = requireElement('#chat-draft-error');
  draftError.textContent = pasteLimitMessage;
  const historyError = document.createElement('p');
  historyError.id = 'chat-history-error';
  historyError.className = 'chat-file-error';
  historyError.setAttribute('role', 'alert');
  historyError.hidden = true;
  status.before(historyError);
  const history = await openChatHistory<Thread>({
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
  const running = new Map<string, HTMLElement>();
  const settlingSandbox = new Set<string>();
  const untouchedTransactions = new WeakMap<Thread, Thread>();
  let current: Thread;
  let bookmark: { anchor: Element; offset: number } | null | undefined = null;
  let unseenInsights = false;
  const requestedTitles = new WeakSet<Thread>();

  function persist(thread: Thread) {
    if (untouchedTransactions.has(thread)) return;
    thread.updatedAt = Date.now();
    if (thread.entries.length || thread.draft.length) saved[thread.id] = thread;
    else delete saved[thread.id];
    void history.save(thread);
  }

  mountChatSuggestions(suggestionsPanel, suggestions);
  const renderConversationHistory = mountConversationHistory(historyList);

  let tailFrame = 0;
  let tailPaused = false;
  let observedTop = chatScroll.scrollTop;
  const tailDistance = () => chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight;
  const followTail = () => !tailPaused && (Boolean(tailFrame) || tailDistance() < 70);

  function updateTranscriptFade() {
    chatScroll.toggleAttribute('data-clipped-top', chatScroll.scrollTop > 1);
  }

  function stopTailScroll() {
    cancelAnimationFrame(tailFrame);
    tailFrame = 0;
  }

  function transcriptTarget(reply?: HTMLElement) {
    const bottom = Math.max(0, chatScroll.scrollHeight - chatScroll.clientHeight);
    if (!reply) return bottom;
    const viewport = chatScroll.getBoundingClientRect();
    if (!viewport.height || reply.parentElement !== transcript) return chatScroll.scrollTop;
    const offset = (reply.getBoundingClientRect().top - viewport.top) * chatScroll.offsetHeight / viewport.height;
    const inset = parseFloat(getComputedStyle(chatScroll).scrollPaddingBlockStart) || 0;
    return Math.min(bottom, Math.max(0, chatScroll.scrollTop + offset - inset));
  }

  function scrollTail(animate = false, reply?: HTMLElement) {
    if (!animate || reduceMotion.matches) {
      stopTailScroll();
      const target = transcriptTarget(reply);
      if (!reply || target > chatScroll.scrollTop) chatScroll.scrollTop = target;
      observedTop = chatScroll.scrollTop;
      if (!reply) tailPaused = false;
      updateTranscriptFade();
      return;
    }
    if (tailFrame || transcriptTarget(reply) - chatScroll.scrollTop < 1) return;
    let lastPosition = chatScroll.scrollTop;
    let lastTime = performance.now();
    function step(time: number) {
      tailFrame = 0;
      if (!chatScroll.clientHeight || chatScroll.scrollTop < lastPosition - 1) return;
      const distance = transcriptTarget(reply) - chatScroll.scrollTop;
      if (distance <= 0) return;
      const settled = distance < 2 || reduceMotion.matches;
      const elapsed = Math.max(1, Math.min(32, time - lastTime));
      chatScroll.scrollTop += settled ? distance : Math.max(1, distance * (1 - Math.exp(-elapsed / 60)));
      lastPosition = chatScroll.scrollTop;
      observedTop = lastPosition;
      lastTime = time;
      if (!settled) tailFrame = requestAnimationFrame(step);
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
    updateTranscriptFade();
    const top = chatScroll.scrollTop;
    if (tailDistance() < 2) tailPaused = false;
    else if (top < observedTop - 1) {
      tailPaused = true;
      stopTailScroll();
    }
    observedTop = top;
  }, { passive: true });

  function showHistory(open: boolean) {
    panel.toggleAttribute('data-history-open', open);
    historyButton.setAttribute('aria-expanded', String(open));
  }

  const needsTitle = (thread: Thread) => !thread.title && thread.id !== insightId && conversationTitlePrompt(thread.entries);

  async function updateHistoryTitle(thread: Thread) {
    if (requestedTitles.has(thread) || !needsTitle(thread)) return;
    requestedTitles.add(thread);
    const title = await history.title(thread.id);
    if (!title) return;
    thread.title = title;
    renderHistory();
  }

  function renderHistory() {
    renderConversationHistory(Object.values(saved).sort((a, b) => b.updatedAt - a.updatedAt).map(thread => ({
      id: thread.id,
      title: thread.id === insightId ? 'Live insights' : thread.title || conversationTitle(thread.entries),
      current: thread.id === current?.id,
    })));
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
    for (const button of transcript.querySelectorAll<HTMLButtonElement>('button[data-choice]')) {
      button.disabled = sending || button.dataset.reply !== current.latestChoice;
    }
    for (const button of transcript.querySelectorAll<HTMLButtonElement>('button[data-sandbox-decision]')) {
      button.disabled = settlingSandbox.has(button.dataset.plan ?? '');
    }
  }

  function beginSavingTransactionDraft(thread: Thread) {
    if (!untouchedTransactions.delete(thread)) return false;
    if (thread === current) history.select(thread.id);
    return true;
  }

  function discardUntouchedTransaction() {
    const previous = untouchedTransactions.get(current);
    if (previous) selectConversation(previous);
    return Boolean(previous);
  }

  const saveDraft = (thread: Thread): SaveDraft => values => api('/api/chat/transactions', {
    ...values, scope, conversationId: thread.legacy ? undefined : thread.id,
  });

  function transactionChanged(thread: Thread): TransactionChanged {
    return (state, observation, change) => onTransactionChange(thread, state, observation, change);
  }

  function onTransactionChange(thread: Thread, state: Parameters<TransactionChanged>[0], observation?: string, change?: Parameters<TransactionChanged>[2]) {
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

  function selectConversation(thread: Thread, focus = false) {
    current = thread;
    upgradeDraft(thread);
    if (thread.id === insightId) {
      unseenInsights = false;
      requireElement('#chat-live-insights').hidden = true;
    }
    if (!untouchedTransactions.has(thread)) history.select(thread.id);
    showHistory(false);
    fileError.hidden = true;
    status.textContent = '';
    editor.render(thread.draft);
    requireElement('#chat-greeting').textContent = thread.greeting;
    panel.dataset.chatState = thread.entries.length ? 'conversation' : 'empty';
    const pendingMessages = new Set(running.values());
    for (const block of transcript.children) {
      if (block instanceof HTMLElement && !pendingMessages.has(block)) unmountMessage(block);
    }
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

  function addEntry(thread: Thread, item: ChatEntry) {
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

  function animateComposerFrom(start: number | null) {
    if (start === null) return;
    const distance = start - composer.getBoundingClientRect().top;
    if (Math.abs(distance) > 1) {
      composer.animate([{ translate: `0 ${distance}px` }, { translate: '0 0' }],
        { duration: 260, easing: 'cubic-bezier(.2,.7,.25,1)' });
    }
  }

  function focusTransaction() {
    const form = transcript.querySelector<HTMLFormElement>('form.transaction-form');
    if (!form || !chatScroll.clientHeight) return;

    const viewport = chatScroll.getBoundingClientRect();
    const prompt = form.closest('[data-transaction-entry]')?.querySelector('.reply-text:not([hidden])');
    const offset = (prompt ?? form).getBoundingClientRect().top - viewport.top;
    const layoutOffset = offset * chatScroll.offsetHeight / viewport.height;
    stopTailScroll();
    chatScroll.scrollTo({ top: chatScroll.scrollTop + layoutOffset - 8, behavior: 'instant' });
    const customer = form.elements.namedItem('customer');
    if (customer instanceof HTMLInputElement) customer.focus({ preventScroll: true });
    return form;
  }

  function openTransaction() {
    if (transcript.querySelector<HTMLFormElement>('form.transaction-form')) {
      focusTransaction();
      return;
    }
    const composerStart = emptyComposerTop();
    addEntry(current, { kind: 'tool', tool: 'open_transaction_form', message: 'Enter the deal details below.',
      values: { currency: 'USD' }, draftPrompt: 'Who is the client? You can tell me here or fill in the form below.' });
    const form = focusTransaction();
    if (reduceMotion.matches || !form) return;
    animateComposerFrom(composerStart);
    form.closest('[data-transaction-entry]')?.animate(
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

  function attach(context: ChatContext, point?: Point) {
    const { contexts } = draftContent(current.draft);
    const duplicate = contexts.some(item => context.transactionId ? item.transactionId === context.transactionId
      : item.question === context.question && item.scope === context.scope);
    if (contexts.length < 4 && !duplicate) {
      editor.insert([{ kind: 'component', context }], { point });
    } else input.focus({ preventScroll: true });
  }

  function renderTransactionEntry(thread: Thread, index: number) {
    if (thread !== current) return;
    const block = transcript.querySelector<HTMLElement>(`[data-entry-index="${index}"]`);
    const item = thread.entries[index];
    if (block && item) settleAssistant(block, item, index, false, transactionChanged(thread), saveDraft(thread), previewTransactions);
  }

  const undoFeedback: Record<string, string | undefined> = {
    undone: 'This change was already undone.',
    undo_stale: 'A later change prevents this undo. Open Transaction Change History to review the latest change.',
    undo_unavailable: 'This change is no longer available to undo.',
  };

  function reconcileUndo(thread: Thread, id: string, outcome: ChangePlan['status'], changes?: JournalEntry[]) {
    if (!undoFeedback[outcome]) return;
    const known = new Map((changes ?? []).map(change => [change.id, change.canUndo]));
    for (const [index, entry] of thread.entries.entries()) {
      if (!entry) continue;
      const plan = entry.sandboxPlan;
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

  async function reviewSandbox(button: HTMLButtonElement) {
    const { plan: planId, sandboxDecision: decision } = button.dataset;
    const thread = current;
    const block = button.closest<HTMLElement>('.agent-message');
    if (!block || !planId || !decision) return;
    const index = Number(block.dataset.entryIndex);
    const item = thread.entries[index];
    if (!item) return;
    const eligible = decision === 'undo' ? ['applied', 'review_undo'].includes(item.sandboxPlan?.status ?? '') ||
      item?.transactionChanges?.some(change => change.id === planId && change.canUndo) : item?.sandboxPlan?.status === 'pending';
    if (!eligible || settlingSandbox.has(planId)) return;
    settlingSandbox.add(planId);
    updateSendButton();
    block.setAttribute('aria-busy', 'true');
    const request = { scope, planId, decision, conversationId: thread.legacy ? undefined : thread.id };
    try {
      const { plan, transactionChanges } = await api<{ plan: ChangePlan; transactionChanges: JournalEntry[] }>('/api/chat/transaction-change', request);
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
      let messageText = error instanceof Error ? error.message : 'The transaction change could not be completed.';
      if (decision === 'undo') {
        const checked = await api<{ status: ChangePlan['status'] }>('/api/chat/transaction-change', { ...request, decision: 'check' }).catch(() => null);
        const feedback = checked && undoFeedback[checked.status];
        if (checked && feedback) {
          if (item.sandboxPlan && checked.status === 'undone') item.sandboxPlan.alreadyUndone = true;
          reconcileUndo(thread, planId, checked.status);
          persist(thread);
          if (thread === current) status.textContent = feedback;
          return;
        }
        messageText = checked?.status === 'applied' ? 'The change is still in place. You can try undo again.' :
          'I couldn’t verify whether the undo applied. Reload to check its status.';
      }
      if (block.isConnected) {
        const message = button.closest('li, section')?.querySelector<HTMLElement>('.sandbox-error');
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

  async function send(message: string, { replyTo, retryButton, contexts = [], files = [], parts, retryTransactionIds, retryChartPoints }: SendOptions = {}) {
    const thread = current;
    const transactionIds = retryTransactionIds ?? (sandboxMutation(message) ? contexts.map(item => item.transactionId).filter((id): id is string => typeof id === 'string' && Boolean(id)) : []);
    const { request, attachment } = prepareMessage(message, transactionIds.length ? [] : contexts, files);
    if (running.has(thread.id) || !request.trim()) return;
    if (attachment) {
      message = '';
      files = [...files, attachment.file];
      parts = [...(parts ?? []).filter(part => typeof part !== 'string'), attachment];
    }
    beginSavingTransactionDraft(thread);
    const composerStart = emptyComposerTop();
    const chartPoints = retryChartPoints ?? contexts.map(item => item.chartPoint).filter((key): key is string => typeof key === 'string' && Boolean(key));
    const chartNotes = !replyTo && !files.length && !transactionIds.length ?
      findChartNotes(getStored(localStorage, chartNoteStorageKey, {}), request, chartPoints) : undefined;
    const draftIndex = !replyTo && !files.length && !transactionIds.length
      ? thread.entries.findLastIndex(entry => entry?.tool === 'open_transaction_form' && !entry.status) : -1;
    const draft = thread.entries[draftIndex];
    const transactionDraft: Partial<SaleFields> | null = draft ? { currency: 'USD', ...draft.values } : null;
    const attempt = draft?.attempt;
    const draftAttemptId = attempt?.payload === draftPayload(transactionDraft ?? undefined) ? attempt.id : undefined;
    const approvalId = thread.entries.findLast(entry => entry && entry.kind !== 'user')?.approvalId;
    if (retryButton) {
      thread.entries[Number(retryButton.dataset.retry)] = null;
      const failed = retryButton.closest('article');
      if (failed) {
        unmountMessage(failed);
        failed.remove();
      }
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
    let replyStarted = false;
    let followReply = false;
    const preview = createReplyPreview({
      paint(text, markdown, partial) {
        const body = requireElement('.reply-text', block);
        if (!replyStarted && !body.hidden && text.trim()) {
          replyStarted = true;
          followReply = thread === current && followTail();
          if (followReply) stopTailScroll();
        }
        paintReply(body, text, markdown, partial);
        if (followReply && thread === current && !tailPaused) scrollTail(true, block);
      },
      metadata(interpretation) {
        const follow = !replyStarted && thread === current && followTail();
        showInterpretation(block, interpretation);
        if (interpretation.tool === 'open_transaction_form' || interpretation.sandboxPlan) requireElement('.reply-text', block).hidden = true;
        if (follow) scrollTail(true);
      },
    });

    try {
      const response = await requestReply<ChatReply>({
        scope, message: request, replyTo, files, conversationId: thread.legacy ? undefined : thread.id,
        previousTopic: previousReplyTopic(thread.entries), transactionIds, chartNotes, transactionDraft, approvalId, draftAttemptId,
      }, preview.receive);
      if (response.kind === 'tool' && thread.entries.some(entry => entry?.kind === 'tool' && !entry.status)) {
        response.kind = 'note';
        response.message = 'Your transaction form is already open.';
        if (response.trace) response.trace.reason = 'Julie kept your existing form open.';
      }
      await preview.finish(response);
      const follow = thread === current && (followReply ? !tailPaused : !replyStarted && followTail());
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
          if (old instanceof HTMLElement) unmountMessage(old);
          old?.replaceWith(mountMessage(draft, draftIndex, thread.latestChoice, transactionChanged(thread), saveDraft(thread), previewTransactions));
        }
      }
      if (response.settledApprovalId) {
        const planIndex = thread.entries.findLastIndex(entry => entry?.approvalId === response.settledApprovalId && entry?.sandboxPlan);
        const previous = thread.entries[planIndex];
        if (previous?.sandboxPlan) {
          previous.sandboxPlan = response.sandboxPlan ?? { ...previous.sandboxPlan, status: 'cancelled' };
          previous.hideUndo = Boolean(response.sandboxPlan);
          delete previous.approvalId;
          if (thread === current) {
            const old = transcript.querySelector<HTMLElement>(`[data-entry-index="${planIndex}"]`);
            if (old) {
              unmountMessage(old);
              old.replaceWith(mountMessage(previous, planIndex, thread.latestChoice, transactionChanged(thread), saveDraft(thread), previewTransactions));
            }
          }
        }
        const plan = response.sandboxPlan;
        if (plan && undoFeedback[plan.status]) reconcileUndo(thread, plan.id, plan.status);
      }
      if (response.draftUpdate && transactionDraft && draft && !draft.status) {
        const form = thread === current ? transcript.querySelector(`[data-transaction-entry="${draftIndex}"] form`) : null;
        if (!form?.hasAttribute('aria-busy')) {
          const values: Partial<SaleFields> = { currency: 'USD', ...draft.values };
          const fields = Object.entries(response.draftUpdate) as Array<[keyof SaleFields, SaleFields[keyof SaleFields]]>;
          const patch = Object.fromEntries(fields
            .filter(([field]) => (values[field] ?? '') === (transactionDraft[field] ?? '')));
          draft.values = { ...values, ...patch };
          form?.dispatchEvent(new CustomEvent('salesroom:transaction-draft', { detail: patch }));
        }
      }
      if (response.presentDraft && draft && !draft.status && !isTransactionSaving(draft)) {
        Object.assign(response, {
          kind: 'tool', tool: 'open_transaction_form', values: draft.values,
          attempt: response.approvalId ? { id: response.approvalId, payload: draftPayload(transactionDraft ?? undefined) } : draft.attempt,
          draftPrompt: response.message,
        });
        const moved: ChatEntry = { ...draft, status: 'moved', values: undefined, attempt: undefined, approvalId: undefined };
        thread.entries[draftIndex] = moved;
        if (thread === current) {
          const old = transcript.querySelector(`[data-transaction-entry="${draftIndex}"]`);
          if (old instanceof HTMLElement) unmountMessage(old);
          old?.replaceWith(mountMessage(moved, draftIndex, thread.latestChoice, transactionChanged(thread), saveDraft(thread), previewTransactions));
        }
      }
      const index = thread.entries.push(response) - 1;
      running.delete(thread.id);
      if (response.choices?.length) thread.latestChoice = response.turnId ?? null;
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
        } else if (follow) scrollTail(true, followReply ? block : undefined);
        status.textContent = [response.confidence && confidenceLabel(response.confidence),
          ...activityScopeText(response.interpretation), ...describeFilters(response.filters).map(part => part.label), response.message, ...reportSummaries(response), response.relatedObservation, ...(response.notices ?? []).map(notice => notice.message)]
          .filter(Boolean).join('. ');
        if (response.kind === 'apply') {
          await waitForPaint();
          if (thread === current && applyChatFilters(response.filters ?? {})) {
            panel.dispatchEvent(new CustomEvent('salesroom:chat-filtered', {
              detail: { conversationId: thread.id, index, filters: response.filters },
            }));
          }
        }
        if (!response.presentDraft && response.kind === 'tool' && !thread.draft.length) focusTransaction();
      }
    } catch {
      const follow = thread === current && followTail();
      if (thread === current && followReply) stopTailScroll();
      preview.stop();
      unmountMessage(block);
      block.remove();
      running.delete(thread.id);
      addEntry(thread, { kind: 'failed', message: 'Couldn’t reach Julie.', request: { message: request, replyTo, files, transactionIds, chartPoints } });
      if (thread === current) {
        if (follow) scrollTail(true);
        status.textContent = 'Message failed. Retry to send it again.';
      }
    } finally {
      if (!block.isConnected) unmountMessage(block);
      if (running.get(thread.id) === block) running.delete(thread.id);
      if (thread === current) updateSendButton();
    }
  }

  async function attachFiles(selected: File[], point?: Point) {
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
      const parts = added.map(file => ({ kind: 'file' as const, file }));
      if (thread === current) {
        fileError.hidden = true;
        editor.insert(parts, { point });
      } else {
        thread.draft.push(...parts);
        persist(thread);
      }
    } catch (error) {
      if (thread !== current) return;
      fileError.textContent = error instanceof Error ? error.message : 'Could not attach those files.';
      fileError.hidden = false;
      input.focus({ preventScroll: true });
    }
  }

  requireElement('#new-chat').addEventListener('click', () => selectConversation(newConversation(), true));
  historyButton.addEventListener('click', () => showHistory(!panel.hasAttribute('data-history-open')));
  historyList.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const id = event.target.closest('button')?.dataset.conversation;
    if (id && saved[id]) selectConversation(saved[id], true);
  });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !panel.hasAttribute('data-history-open')) return;
    showHistory(false);
    historyButton.focus();
    event.preventDefault();
  });
  requireElement('#chat-live-insights').addEventListener('click', () => selectConversation(saved[insightId], true));
  requireElement('#attach-file').addEventListener('click', () => filePicker.click());
  filePicker.addEventListener('change', () => {
    if (filePicker.files?.length) void attachFiles([...filePicker.files]);
    filePicker.value = '';
  });
  panel.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  panel.addEventListener('drop', event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    const point = event.target instanceof Node && input.contains(event.target) ? { x: event.clientX, y: event.clientY } : undefined;
    void attachFiles([...event.dataTransfer.files], point);
  });
  requireElement<HTMLFormElement>('#chat-form').addEventListener('submit', event => {
    event.preventDefault();
    const { text, contexts, files } = draftContent(current.draft);
    send(text.trim(), { contexts, files, parts: current.draft });
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!sendButton.disabled) requireElement<HTMLFormElement>('#chat-form').requestSubmit();
    }
  });
  suggestionsPanel.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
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
    if (!(event.target instanceof Element)) return;
    if (event.detail === 3) {
      const bubble = event.target.closest('.user-message > p');
      if (bubble) window.getSelection()?.selectAllChildren(bubble);
    }
    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (link?.origin === location.origin && link.pathname === '/' && transactionViewFilters(link.search) &&
        !event.defaultPrevented && !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
        !link.hasAttribute('download') && (!link.target || link.target === '_self')) {
      event.preventDefault();
      const message = link.closest<HTMLElement>('[data-entry-index]');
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
        const request = current.entries[Number(retry)]?.request;
        if (!request) return;
        const { message, replyTo, files, transactionIds, chartPoints } = request;
        send(message, { replyTo, retryButton: button, files, retryTransactionIds: transactionIds, retryChartPoints: chartPoints });
      } else if (choice) {
        send(choice, { replyTo: reply });
      }
    }
    if (copy !== undefined) {
      const item = current.entries[Number(copy)];
      if (!item) return;
      const message = item.parts?.map(part => typeof part === 'string' ? part : ` ${part.label} `).join('').trim();
      const reply = item.kind === 'insight' && item.insight ? Object.values(insightText(item.insight)).filter(Boolean).join(' ')
        : item.markdown ?? (message || item.message);
      const attachments = item.parts ? [] : [...item.files ?? [], ...(item.contexts ?? []).map(context => context.label || context.question)];
      const scope = [...describeFilters(item.filters).map(part => part.label), ...activityScopeText(item.interpretation)].join(' · ');
      const notes = (item.chartNotes?.excerpts ?? []).map(note => [note.label, note.details, note.text].filter(Boolean).join(' · '));
      const deals = (item.transactionPreview?.deals ?? item.report?.deals ?? []).map(deal =>
        `${deal.customer} · ${dealAmount(deal)} · ${deal.rep} · ${localDateTime(deal.date)}`);
      const text = [
        reply, item.salesBreakdown, attachments.join(' '), scope, reportSummaries(item).join('\n'), deals.join('\n'),
        item.kind === 'apply' && `[View Transactions](${transactionViewUrl(item.filters ?? {})})`,
        notes.join('\n'),
        item.relatedObservation, ...(item.notices ?? []).map(notice => notice.message), ...(item.choices ?? []),
      ].filter(Boolean).join('\n\n');
      navigator.clipboard.writeText(text).then(() => {
        status.textContent = 'Message copied.';
      }).catch(() => { status.textContent = 'Could not copy the message.'; });
    }
  });

  selectConversation((history.active ? saved[history.active] : undefined) ?? newConversation());
  void (async () => {
    const recent = Object.values(saved).sort((a, b) => b.updatedAt - a.updatedAt).filter(needsTitle).slice(0, 3);
    for (const thread of recent) await updateHistoryTitle(thread);
  })();

  function threadForReply(reply: unknown) {
    if (!reply || typeof reply !== 'object' || !('index' in reply) || typeof reply.index !== 'number' ||
        !Number.isInteger(reply.index) || reply.index < 0 || !('conversationId' in reply) ||
        typeof reply.conversationId !== 'string') return null;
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
    receiveInsights(insights: Insight[], live: boolean) {
      const follow = followTail();
      const thread = saved[insightId] ?? newConversation(insightId);
      const seen = new Set(thread.entries.map(entry => entry?.insight?.id));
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
        requireElement('#chat-live-insights').hidden = false;
        status.textContent = 'New live insight.';
      }
      if (follow) scrollTail();
      return live ? added : 0;
    },
    hasReply: (reply: unknown) => Boolean(threadForReply(reply)),
    get chatReturnUsed() { return history.chatReturnUsed; },
    markChatReturnUsed: () => history.markChatReturnUsed(),
    focusReply(reply: ReplyPosition) {
      const thread = threadForReply(reply);
      if (!thread) return;
      if (current !== thread) selectConversation(thread);
      const message = transcript.querySelector<HTMLElement>(`[data-entry-index="${reply.index}"]`);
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
