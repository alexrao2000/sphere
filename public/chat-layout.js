import { byId, getStored, putStored } from './ui.js';

function enablePopoverGestures(popover, header, chat) {
  const handle = byId('resize-assistant');
  const storageKey = 'salesroom.popoverSize';
  let gesture = null;

  function place(left, top) {
    const right = document.documentElement.clientWidth - popover.offsetWidth;
    const bottom = innerHeight - popover.offsetHeight;
    const clamp = (space, distance) => Math.max(16, Math.min(space - 16, distance));
    popover.style.setProperty('--float-right', `${clamp(right, right - left)}px`);
    popover.style.setProperty('--float-bottom', `${clamp(bottom, bottom - top)}px`);
  }

  function keepInView() {
    if (popover.hidden || !popover.style.getPropertyValue('--float-right')) return;
    const rect = popover.getBoundingClientRect();
    place(rect.left, rect.top);
  }

  function resize(width, height) {
    chat.rememberViewport();
    if (Number.isFinite(width) && Number.isFinite(height)) {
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
    putStored(localStorage, storageKey, { width: popover.offsetWidth, height: popover.offsetHeight });
  }

  const preferred = getStored(localStorage, storageKey, null);
  if (preferred) resize(preferred.width, preferred.height);

  header.addEventListener('pointerdown', event => {
    if (popover.hidden || popover.inert || event.button !== 0 || gesture || event.target.closest('button')) return;
    const bounds = popover.getBoundingClientRect();
    header.setPointerCapture(event.pointerId);
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      left: bounds.left, top: bounds.top,
    };
    popover.dataset.moving = '';
  });
  header.addEventListener('pointermove', event => {
    if (!popover.hasAttribute('data-moving') || gesture?.id !== event.pointerId) return;
    place(gesture.left + event.clientX - gesture.x, gesture.top + event.clientY - gesture.y);
  });
  header.addEventListener('lostpointercapture', event => {
    if (!popover.hasAttribute('data-moving') || gesture?.id !== event.pointerId) return;
    gesture = null;
    delete popover.dataset.moving;
  });

  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || gesture) return;
    handle.setPointerCapture(event.pointerId);
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      width: popover.offsetWidth, height: popover.offsetHeight,
    };
    popover.dataset.resizing = '';
  });
  handle.addEventListener('pointermove', event => {
    if (!popover.hasAttribute('data-resizing') || gesture?.id !== event.pointerId) return;
    resize(gesture.width + gesture.x - event.clientX, gesture.height + gesture.y - event.clientY);
  });
  handle.addEventListener('lostpointercapture', event => {
    if (!popover.hasAttribute('data-resizing') || gesture?.id !== event.pointerId) return;
    gesture = null;
    delete popover.dataset.resizing;
    if (!popover.hidden) saveSize();
  });

  const directions = { ArrowLeft: [24, 0], ArrowRight: [-24, 0], ArrowUp: [0, 24], ArrowDown: [0, -24] };
  handle.addEventListener('keydown', event => {
    const delta = directions[event.key];
    if (!delta) return;
    event.preventDefault();
    resize(popover.offsetWidth + delta[0], popover.offsetHeight + delta[1]);
    saveSize();
  });
  handle.addEventListener('click', event => {
    if (event.detail !== 0) return;
    resize();
    putStored(localStorage, storageKey, null);
  });
  window.addEventListener('resize', keepInView);
  return keepInView;
}

export function createChatLayout(chat) {
  const popover = byId('chat-popover');
  const split = byId('chat-split');
  const panel = byId('assistant');
  const page = byId('chat-page');
  const overview = byId('overview-page');
  const launcher = byId('open-assistant');
  const heading = byId('assistant-heading');
  const expand = byId('expand-assistant');
  const splitButton = byId('split-assistant');
  const dock = byId('dock-assistant');
  const close = byId('close-assistant');
  const badge = byId('chat-badge');
  const notice = byId('insight-status');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const canSplit = matchMedia('(min-width: 1050px)');
  let unread = getStored(sessionStorage, 'salesroom.unreadInsights', 0);
  let opener = null;
  let animation = null;
  let closeMotion = null;
  let overviewScroll = 0;
  const keepPopoverInView = enablePopoverGestures(popover, panel.querySelector('.assistant-header'), chat);

  function renderUnread() {
    badge.hidden = unread === 0;
    const label = 'Open sales assistant';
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

  function animate(keyframes, duration) {
    animation?.cancel();
    if (!reduceMotion.matches) {
      animation = panel.animate(keyframes, { duration, easing: 'cubic-bezier(.2,.7,.25,1)' });
    }
  }

  function animateFrom(from) {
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
    expand.hidden = full;
    close.hidden = full;
    splitButton.hidden = !canSplit.matches || besideDashboard;
    dock.hidden = !full && !besideDashboard;
  }

  function openPane(pane, trigger, enterMotion = true) {
    if (!pane.hidden) return;
    detachChat();
    opener = trigger;
    pane.append(panel);
    pane.hidden = false;
    launcher.setAttribute('aria-expanded', String(pane === popover));
    updateControls();
    if (pane === popover) keepPopoverInView();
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
    popover.inert = true;
    closeMotion = popover.animate([
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: 'translateY(10px) scale(.94)' },
    ], { duration: 170, easing: 'ease-in', fill: 'forwards' });
    closeMotion.onfinish = () => {
      detachChat(true);
      launcher.animate([
        { opacity: 0, transform: 'scale(.85)' }, { opacity: 1, transform: 'none' },
      ], { duration: 130, easing: 'ease-out' });
    };
  }

  function showRoute(focus = false) {
    detachChat();
    animation?.cancel();
    const full = location.pathname === '/chat';
    const leavingOverview = full && !overview.hidden;
    const returningToOverview = !full && overview.hidden;
    if (leavingOverview) overviewScroll = window.scrollY;
    if (!page.hidden) chat.rememberViewport();
    document.body.dataset.view = full ? 'chat' : 'overview';
    page.hidden = !full;
    overview.hidden = full;
    if (returningToOverview) window.scrollTo(0, overviewScroll);
    updateControls();
    document.title = full ? 'Salesroom · Chat' : 'Salesroom · Sales overview';
    for (const link of document.querySelectorAll('.nav-link')) {
      if ((link.pathname === '/chat') === full) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (full) {
      chat.restoreViewport();
      markRead();
    }
    if (focus) (full ? heading : byId('overview-title')).focus({ preventScroll: true });
    document.dispatchEvent(new Event('salesroom:route'));
  }

  function navigate(path, focus = true) {
    history.pushState(null, '', path);
    showRoute(focus);
  }

  launcher.addEventListener('click', () => openPane(popover, launcher));
  const newTransaction = byId('new-transaction');
  newTransaction.addEventListener('click', () => {
    if (split.hidden) openPane(popover, newTransaction);
    chat.openTransaction();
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

  byId('view-transactions').addEventListener('click', () => {
    if (!page.hidden) navigate('/', false);
    const target = byId('transactions-heading');
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  });

  for (const link of document.querySelectorAll('[data-workspace-link]')) {
    link.addEventListener('click', event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (link.pathname !== location.pathname) navigate(link.pathname);
    });
  }
  canSplit.addEventListener('change', () => {
    if (!canSplit.matches && !split.hidden) openPane(popover, launcher, false);
    updateControls();
  });
  function restoreRoute(focus = false) {
    showRoute(focus);
    if (location.pathname === '/transactions/new') {
      openPane(popover, newTransaction);
      chat.openTransaction();
    }
  }

  window.addEventListener('popstate', () => restoreRoute(true));
  renderUnread();
  restoreRoute();

  return {
    showOverview() {
      if (!page.hidden) navigate('/', false);
    },
    revealChat() {
      if (page.hidden && split.hidden) openPane(popover, launcher);
    },
    showInsights(count) {
      if (!count || !popover.hidden || !split.hidden || !page.hidden) return;
      unread += count;
      renderUnread();
      notice.textContent = unread === 1 ? 'New sales insight' : `${unread} new sales insights`;
    },
  };
}
