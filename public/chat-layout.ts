import { getStored, putStored, requireElement } from './ui.ts';
import { transactionViewFilters, transactionViewUrl } from '../shared/filters.ts';
import { addResizeHandles, resizeBounds } from './resize-edges.ts';
import type { TransactionFilters } from '../shared/filters.ts';
import type { createDashboard } from './dashboard.ts';

type Point = { x: number; y: number };
type Anchor = { right: number; bottom: number };
type MoveGesture = Point & { element: HTMLElement; id: number; left: number; top: number };
type ResizeGesture = { bounds: DOMRect; growth: number };
type Reply = { conversationId: string; index: number };
type ReplySource = Reply & { mode: 'full' | 'split' | 'popover' };
type NavigationState = {
  transactionSource?: ReplySource | null;
  transactionFiltersChanged?: boolean;
  resumeChat?: ReplySource;
};
type ChatViewport = { rememberViewport(): void; restoreViewport(): void };
type ChatLayoutControls = ChatViewport & {
  discardUntouchedTransaction(): void;
  openInsights(): void;
  startTransactionDraft(): void;
  hasReply(source: unknown): boolean;
  focusReply(source: Reply): void;
  markChatReturnUsed(): void;
  chatReturnUsed: boolean;
};
type RouteOptions = { focus: boolean; slide: boolean; keepChat: boolean; initial: boolean };

function fixedViewportWidth(element: HTMLElement) {
  // A stable scrollbar gutter can reduce the fixed containing block without reducing clientWidth.
  const right = Number.parseFloat(getComputedStyle(element).right);
  return element.getBoundingClientRect().right + right;
}

function enableFloatingChat(
  popover: HTMLElement, launcher: HTMLElement, header: HTMLElement, chat: ChatViewport,
  { split, undock }: { split: HTMLElement; undock: () => void },
) {
  const sizeKey = 'salesroom.popoverSize';
  const positionKey = 'salesroom.chatPosition';
  const margin = 16;
  let gesture: MoveGesture | ResizeGesture | null = null;
  let draggedLauncher = false;
  let anchor = getStored<Anchor | null>(localStorage, positionKey, null);
  const baseHeight = () => parseFloat(getComputedStyle(popover).minBlockSize);

  function available(element: HTMLElement) {
    return {
      right: fixedViewportWidth(element) - element.offsetWidth,
      bottom: innerHeight - element.offsetHeight,
    };
  }

  function keepInView() {
    if (!anchor || !Number.isFinite(anchor.right) || !Number.isFinite(anchor.bottom)) return;
    for (const element of [popover, launcher]) {
      if (element.hidden) continue;
      const { right, bottom } = available(element);
      const clamp = (space: number, distance: number) => Math.max(margin, Math.min(space - margin, distance));
      element.style.setProperty('--float-right', `${clamp(right, anchor.right)}px`);
      element.style.setProperty('--float-bottom', `${element === popover ? anchor.bottom : clamp(bottom, anchor.bottom)}px`);
    }
  }

  function place(element: HTMLElement, left: number, top: number) {
    const { right, bottom } = available(element);
    const composerGrowth = element === popover ? element.offsetHeight - baseHeight() : 0;
    anchor = {
      right: Math.max(margin, Math.min(right - margin, right - left)),
      bottom: Math.max(margin, Math.min(bottom - margin, bottom - top) + composerGrowth),
    };
    keepInView();
  }

  function resize(width?: number, height?: number) {
    chat.rememberViewport();
    if (width !== undefined && height !== undefined && Number.isFinite(width) && Number.isFinite(height)) {
      popover.style.setProperty('--chat-width', `${Math.max(width, 0)}px`);
      popover.style.setProperty('--chat-height', `${Math.max(height, 0)}px`);
    } else {
      popover.style.removeProperty('--chat-width');
      popover.style.removeProperty('--chat-height');
    }
    keepInView();
    chat.restoreViewport();
  }

  function saveSize() {
    putStored(localStorage, sizeKey, { width: popover.offsetWidth, height: baseHeight() });
  }

  const preferred = getStored<{ width: number; height: number } | null>(localStorage, sizeKey, null);
  if (preferred) resize(preferred.width, preferred.height);

  function startMove(event: PointerEvent, element: HTMLElement) {
    if (element.hidden || element.inert || event.button !== 0 || !event.isPrimary || gesture) return;
    const bounds = element.getBoundingClientRect();
    draggedLauncher = false;
    gesture = {
      element, id: event.pointerId, x: event.clientX, y: event.clientY,
      left: bounds.left, top: bounds.top,
    };
  }

  header.addEventListener('pointerdown', event => {
    if (event.target instanceof Element && event.target.closest('button')) return;
    if (!split.hidden) startMove(event, split);
    else if (!popover.hidden) startMove(event, popover);
  });
  launcher.addEventListener('pointerdown', event => startMove(event, launcher));

  const pointerSurface = document.body;
  pointerSurface.addEventListener('pointermove', event => {
    if (!gesture || !('id' in gesture) || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.element.hasAttribute('data-moving')) {
      if (Math.hypot(dx, dy) < 5) return;
      // Keep capture on an ancestor that stays connected as the chat changes panes.
      pointerSurface.setPointerCapture(event.pointerId);
      if (gesture.element === split) {
        undock();
        gesture.element = popover;
      }
      gesture.element.dataset.moving = '';
    }
    place(gesture.element, gesture.left + dx, gesture.top + dy);
  });

  function finishMove(event: PointerEvent) {
    if (!gesture || !('id' in gesture) || gesture.id !== event.pointerId) return;
    const { element } = gesture;
    gesture = null;
    if (!element.hasAttribute('data-moving')) return;
    delete element.dataset.moving;
    draggedLauncher = element === launcher;
    putStored(localStorage, positionKey, anchor);
  }

  pointerSurface.addEventListener('pointerup', finishMove);
  pointerSurface.addEventListener('pointercancel', finishMove);
  pointerSurface.addEventListener('lostpointercapture', event => {
    if (event.target === pointerSurface) finishMove(event);
  });
  launcher.addEventListener('click', event => {
    if (draggedLauncher && event.detail !== 0) event.stopImmediatePropagation();
    draggedLauncher = false;
  }, { capture: true });

  const launcherDirections: Record<string, Point | undefined> = { ArrowLeft: { x: -24, y: 0 }, ArrowRight: { x: 24, y: 0 }, ArrowUp: { x: 0, y: -24 }, ArrowDown: { x: 0, y: 24 } };
  launcher.addEventListener('keydown', event => {
    const delta = launcherDirections[event.key];
    if (!delta) return;
    event.preventDefault();
    const bounds = launcher.getBoundingClientRect();
    place(launcher, bounds.left + delta.x, bounds.top + delta.y);
    putStored(localStorage, positionKey, anchor);
  });

  addResizeHandles(popover, {
    className: 'chat-resize ds-focus',
    label: 'Resize chat',
    onStart() {
      if (popover.hidden || popover.inert || gesture) return false;
      const bounds = popover.getBoundingClientRect();
      gesture = { bounds, growth: bounds.height - baseHeight() };
      popover.dataset.resizing = '';
    },
    onMove(edge, dx, dy) {
      if (!gesture || !('bounds' in gesture)) return;
      const { bounds, growth } = gesture;
      const viewportWidth = fixedViewportWidth(popover);
      const box = resizeBounds(bounds, edge, dx, dy, {
        left: margin, top: margin, right: viewportWidth - margin, bottom: innerHeight - margin,
        minWidth: Math.min(300, viewportWidth - 2 * margin),
        minHeight: Math.min(280 + growth, innerHeight - 2 * margin),
      });
      anchor = { right: viewportWidth - box.left - box.width, bottom: innerHeight - box.top - box.height + growth };
      resize(box.width, box.height - growth);
    },
    onEnd() {
      gesture = null;
      delete popover.dataset.resizing;
      if (popover.hidden) return;
      saveSize();
      putStored(localStorage, positionKey, anchor);
    },
    onReset() {
      resize();
      putStored(localStorage, sizeKey, null);
    },
  });
  window.addEventListener('resize', keepInView);
  keepInView();
  return keepInView;
}

export function createChatLayout(chat: ChatLayoutControls, dashboard: ReturnType<typeof createDashboard>) {
  const popover = requireElement('#chat-popover');
  const split = requireElement('#chat-split');
  const panel = requireElement('#assistant');
  const page = requireElement('#chat-page');
  const overview = requireElement('#overview-page');
  const transactions = requireElement('#transactions');
  const tabs = requireElement('.top-tabs');
  const navLinks = [...tabs.querySelectorAll<HTMLAnchorElement>('.nav-link')];
  const launcher = requireElement('#open-assistant');
  const heading = requireElement('#assistant-heading');
  const expand = requireElement('#expand-assistant');
  const splitButton = requireElement('#split-assistant');
  const dock = requireElement('#dock-assistant');
  const close = requireElement('#close-assistant');
  const badge = requireElement('#chat-badge');
  const notice = requireElement('#insight-status');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const canSplit = matchMedia('(min-width: 1050px)');
  let unread = getStored(sessionStorage, 'salesroom.unreadInsights', 0);
  let opener: HTMLElement | null = null;
  let animation: Animation | null = null;
  let closeMotion: Animation | null = null;
  let overviewScroll = 0;
  let viewMotion: Animation | null = null;
  const keepFloatingChatInView = enableFloatingChat(popover, launcher, requireElement('#assistant .assistant-header'), chat, {
    split,
    undock: () => openPane(popover, launcher, false),
  });
  const input = requireElement('#chat-input');
  const composerField = requireElement<HTMLElement>('.composer-field:has(> #chat-input)');

  function syncDraftGrowth(height = composerField.offsetHeight) {
    if (!height) return;
    const growth = Math.max(0, height - parseFloat(getComputedStyle(input).minBlockSize));
    for (const pane of [popover, split, page]) pane.style.setProperty('--draft-growth', `${growth}px`);
  }
  new ResizeObserver(([entry]) => {
    const height = entry.borderBoxSize[0].blockSize;
    if (height) composerField.style.blockSize = `${height}px`;
  }).observe(input, { box: 'border-box' });
  new ResizeObserver(([entry]) => syncDraftGrowth(entry.borderBoxSize[0].blockSize))
    .observe(composerField, { box: 'border-box' });

  function positionIndicator() {
    const active = navLinks.find(link => link.hasAttribute('aria-current'));
    if (!active) return;
    tabs.style.setProperty('--tab-start', `${active.offsetLeft}px`);
    tabs.style.setProperty('--tab-width', `${active.offsetWidth}px`);
    tabs.dataset.indicator = '';
  }
  const tabResize = new ResizeObserver(positionIndicator);
  for (const link of navLinks) tabResize.observe(link);

  const header = requireElement('.topbar:has(.top-tabs)');
  const hoverPointer = matchMedia('(hover: hover) and (pointer: fine)');
  let hideTabsTimer: ReturnType<typeof setTimeout> | undefined;
  header.addEventListener('pointerenter', () => {
    clearTimeout(hideTabsTimer);
    header.removeAttribute('data-tabs-hover-grace');
  });
  header.addEventListener('pointerleave', event => {
    if (!hoverPointer.matches || event.pointerType === 'touch') return;
    header.setAttribute('data-tabs-hover-grace', '');
    hideTabsTimer = setTimeout(() => header.removeAttribute('data-tabs-hover-grace'), 500);
  });

  function renderUnread() {
    badge.hidden = unread === 0;
    const label = 'Open Julie';
    launcher.setAttribute('aria-label', unread
      ? `${label}, ${unread} new ${unread === 1 ? 'insight' : 'insights'}`
      : label);
    launcher.title = label;
    putStored(sessionStorage, 'salesroom.unreadInsights', unread);
  }

  function markRead() {
    unread = 0;
    notice.textContent = '';
    renderUnread();
  }

  function animate(keyframes: Keyframe[], duration: number) {
    animation?.cancel();
    if (!reduceMotion.matches) {
      animation = panel.animate(keyframes, { duration, easing: 'cubic-bezier(.2,.7,.25,1)' });
    }
  }

  function animateFrom(from: DOMRect) {
    const to = panel.getBoundingClientRect();
    animate([
      {
        transformOrigin: 'top left',
        transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
      },
      { transformOrigin: 'top left', transform: 'none' },
    ], 340);
  }

  function updateControls() {
    const full = !page.hidden;
    const besideDashboard = !split.hidden;
    launcher.hidden = full || besideDashboard || !popover.hidden;
    syncDraftGrowth();
    keepFloatingChatInView();
    expand.hidden = full;
    close.hidden = full;
    splitButton.hidden = !canSplit.matches || besideDashboard;
    dock.hidden = !full && !besideDashboard;
  }

  function openPane(pane: HTMLElement, trigger: HTMLElement, enterMotion = true) {
    if (!pane.hidden) return;
    detachChat();
    opener = trigger;
    pane.append(panel);
    pane.hidden = false;
    launcher.setAttribute('aria-expanded', String(pane === popover));
    updateControls();
    chat.restoreViewport();
    markRead();
    heading.focus({ preventScroll: true });
    if (enterMotion) animate([
      { opacity: 0, transformOrigin: 'bottom right', transform: 'translateY(10px) scale(.94)' },
      { opacity: 1, transformOrigin: 'bottom right', transform: 'none' },
    ], 220);
  }

  function detachChat(restoreFocus = false) {
    if (popover.hidden && split.hidden) return;
    chat.rememberViewport();
    animation?.cancel();
    closeMotion?.cancel();
    closeMotion = null;
    popover.inert = false;
    popover.hidden = true;
    split.hidden = true;
    page.append(panel);
    launcher.setAttribute('aria-expanded', 'false');
    updateControls();
    renderUnread();
    if (restoreFocus) (opener?.isConnected ? opener : launcher).focus({ preventScroll: true });
    opener = null;
  }

  function closePane() {
    if (closeMotion || (popover.hidden && split.hidden)) return;
    if (reduceMotion.matches || popover.hidden) return detachChat(true);
    animation?.cancel();
    const from = popover.getBoundingClientRect();
    launcher.hidden = false;
    keepFloatingChatInView();
    const to = launcher.getBoundingClientRect();
    launcher.hidden = true;
    popover.inert = true;
    closeMotion = popover.animate([
      { transformOrigin: 'top left', transform: 'translate(0, 0) scale(1)' },
      { transformOrigin: 'top left', transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})` },
    ], { duration: 245, easing: 'cubic-bezier(.4,0,.25,1)', fill: 'forwards' });
    closeMotion.onfinish = () => detachChat(true);
  }

  function showRoute({ focus, slide, keepChat, initial }: RouteOptions) {
    if (!keepChat) detachChat();
    animation?.cancel();
    viewMotion?.cancel();
    const full = location.pathname === '/chat';
    const enteringChat = full && page.hidden;
    const leavingOverview = full && !overview.hidden;
    const returningToOverview = !full && overview.hidden;
    if (leavingOverview) overviewScroll = window.scrollY;
    if (!page.hidden) chat.rememberViewport();
    document.body.dataset.view = full ? 'chat' : 'overview';
    page.hidden = !full;
    overview.hidden = full;
    if (returningToOverview) window.scrollTo(0, overviewScroll);
    updateControls();
    document.title = full ? 'Sphere · Chat' : 'Sphere · Overview';
    for (const link of navLinks) {
      const current = (link.pathname === '/chat') === full;
      if (current && !link.hasAttribute('aria-current')) link.setAttribute('aria-current', 'page');
      else if (!current) link.removeAttribute('aria-current');
    }
    positionIndicator();
    if (!reduceMotion.matches && ((enteringChat && (initial || slide)) || (slide && returningToOverview))) {
      const keyframes = full
        ? [{ opacity: 0, translate: slide ? '16px' : '0px' }, { opacity: 1, translate: '0px' }]
        : [{ translate: '-16px' }, { translate: '0px' }];
      viewMotion = (full ? page : overview).animate(keyframes,
        { duration: full ? 240 : 210, easing: 'cubic-bezier(.2,.7,.25,1)' });
    }
    if (full) {
      chat.restoreViewport();
      markRead();
    }
    if (focus) (full ? heading : requireElement('#overview-title')).focus({ preventScroll: true });
    document.dispatchEvent(new Event('salesroom:route'));
  }

  function navigate(path: string, focus = true, slide = false, state: NavigationState | null = null) {
    if ((path === '/chat') !== (location.pathname === '/chat')) discardModifiedSource();
    if (state || path !== location.pathname + location.search + location.hash) {
      const { transactionSource, transactionFiltersChanged } = history.state ?? {};
      history.pushState(state ?? (transactionSource ? { transactionSource, transactionFiltersChanged } : null), '', path);
    }
    restoreRoute(focus, slide);
  }

  launcher.addEventListener('click', () => {
    chat.discardUntouchedTransaction();
    if (unread) chat.openInsights();
    openPane(popover, launcher);
  });
  const newTransaction = requireElement('#new-transaction');
  newTransaction.addEventListener('click', () => {
    if (split.hidden) openPane(popover, newTransaction);
    chat.startTransactionDraft();
  });

  close.addEventListener('click', () => closePane());
  for (const pane of [popover, split]) {
    pane.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      closePane();
    });
  }

  expand.addEventListener('click', () => {
    const from = panel.getBoundingClientRect();
    navigate('/chat');
    animateFrom(from);
  });
  splitButton.addEventListener('click', () => {
    if (!canSplit.matches) return;
    const from = panel.getBoundingClientRect();
    if (!page.hidden) navigate('/', false);
    openPane(split, launcher, false);
    const bounds = split.getBoundingClientRect();
    if (bounds.bottom < 80 || bounds.top >= innerHeight - 80) split.scrollIntoView({ block: 'center' });
    animateFrom(from);
  });
  dock.addEventListener('click', () => {
    const from = panel.getBoundingClientRect();
    if (!page.hidden) navigate('/', false);
    openPane(popover, launcher, false);
    animateFrom(from);
  });

  function showTransactions() {
    if (location.pathname !== '/' || !transactionViewFilters(location.search)) return;
    if (transactions.inert) {
      document.addEventListener('salesroom:overview-ready', showTransactions, { once: true });
      return;
    }
    const target = requireElement('#transactions-heading');
    target.focus({ preventScroll: true });
    transactions.scrollIntoView({ block: 'start' });
  }

  function replySource(reply: Reply): ReplySource {
    const mode = !page.hidden ? 'full' : !split.hidden ? 'split' : 'popover';
    return { ...reply, mode };
  }

  function saveTransactionSource(source: ReplySource | null, changed: boolean, filters?: TransactionFilters) {
    const path = filters && location.pathname === '/' && transactionViewFilters(location.search) ? transactionViewUrl(filters) : undefined;
    history.replaceState({ ...history.state, transactionSource: source, transactionFiltersChanged: changed }, '', path);
  }

  function discardModifiedSource() {
    if (history.state?.transactionFiltersChanged) saveTransactionSource(null, false);
  }

  function updateChatReturn() {
    const available = page.hidden && chat.hasReply(history.state?.transactionSource);
    dashboard.setChatReturn(available ? (chat.chatReturnUsed ? 'used' : 'new') : null);
  }

  function returnToReply(source: ReplySource) {
    if (source.mode === 'full') {
      if (page.hidden) navigate('/chat', false);
    } else if (page.hidden) {
      openPane(source.mode === 'split' && canSplit.matches ? split : popover, launcher, false);
    }
    chat.focusReply(source);
  }

  panel.addEventListener('salesroom:view-transactions', event => {
    if (!(event instanceof CustomEvent)) return;
    const { path, reply } = event.detail as { path: string; reply: Reply };
    if (!chat.hasReply(reply)) return navigate(path, false, false, {});
    const source = replySource(reply);
    history.replaceState({ ...history.state, resumeChat: source }, '');
    navigate(path, false, false, { transactionSource: source });
  });
  transactions.addEventListener('salesroom:return-to-chat', () => {
    const source = (history.state as NavigationState | null)?.transactionSource;
    const hasReply = source && chat.hasReply(source);
    if (hasReply) chat.markChatReturnUsed();
    discardModifiedSource();
    updateChatReturn();
    if (source && hasReply) returnToReply(source);
  });
  transactions.addEventListener('salesroom:table-filtered-manually', event => {
    const source = (history.state as NavigationState | null)?.transactionSource;
    if (source && chat.hasReply(source) && event instanceof CustomEvent) saveTransactionSource(source, true, event.detail);
  });
  panel.addEventListener('salesroom:chat-filtered', event => {
    if (!(event instanceof CustomEvent)) return;
    const { filters, ...reply } = event.detail as Reply & { filters: TransactionFilters };
    saveTransactionSource(chat.hasReply(reply) ? replySource(reply) : null, false, filters);
    updateChatReturn();
    if (popover.hidden) return;
    const { top, bottom } = requireElement('#transactions-heading').getBoundingClientRect();
    if (top < 0 || bottom > innerHeight) {
      transactions.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'instant' : 'smooth' });
    }
  });

  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-workspace-link]')) {
    link.addEventListener('click', event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (link.pathname !== location.pathname || location.search) navigate(link.pathname, true, link.classList.contains('nav-link'));
    });
  }
  canSplit.addEventListener('change', () => {
    if (!canSplit.matches && !split.hidden) openPane(popover, launcher, false);
    updateControls();
  });
  function restoreRoute(focus = false, slide = false, initial = false, resumeChat: ReplySource | null = null) {
    resumeChat = chat.hasReply(resumeChat) ? resumeChat : null;
    const filters = location.pathname === '/' && transactionViewFilters(location.search);
    showRoute({ focus: focus && !filters && !resumeChat, slide,
      keepChat: Boolean((filters || resumeChat) && page.hidden), initial: initial && !resumeChat });
    updateChatReturn();
    if (filters) {
      if (!initial) dashboard.restoreFilters(filters);
      if (!resumeChat) showTransactions();
    }
    if (resumeChat) returnToReply(resumeChat);
    if (!resumeChat && location.pathname === '/transactions/new') {
      openPane(popover, newTransaction);
      chat.startTransactionDraft();
    }
  }

  window.addEventListener('resize', () => closeMotion?.finish());
  window.addEventListener('popstate', event => restoreRoute(true, !event.state?.resumeChat, false, event.state?.resumeChat));
  renderUnread();
  const restoredFromHistory = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward';
  restoreRoute(false, false, true, restoredFromHistory ? history.state?.resumeChat : null);

  return {
    showOverview() {
      if (!page.hidden) navigate('/', false);
    },
    revealChat(full?: boolean) {
      if (full) navigate('/chat', false);
      else if (page.hidden && split.hidden) openPane(popover, launcher);
    },
    showInsights(count: number) {
      if (!count || !popover.hidden || !split.hidden || !page.hidden) return;
      unread += count;
      renderUnread();
      notice.textContent = unread === 1 ? 'New sales insight' : `${unread} new sales insights`;
    },
  };
}
