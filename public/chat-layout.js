import { byId, getStored, putStored } from './ui.js';
import { transactionViewFilters } from './filters.js';

function enableFloatingChat(popover, launcher, header, chat) {
  const handle = byId('resize-assistant');
  const sizeKey = 'salesroom.popoverSize';
  const positionKey = 'salesroom.chatPosition';
  const margin = 16;
  let gesture = null;
  let draggedLauncher = false;
  let anchor = getStored(localStorage, positionKey, null);
  const baseHeight = () => parseFloat(getComputedStyle(popover).minBlockSize);

  function available(element) {
    return {
      right: document.documentElement.clientWidth - element.offsetWidth,
      bottom: innerHeight - element.offsetHeight,
    };
  }

  function keepInView() {
    if (!Number.isFinite(anchor?.right) || !Number.isFinite(anchor?.bottom)) return;
    for (const element of [popover, launcher]) {
      if (element.hidden) continue;
      const { right, bottom } = available(element);
      const clamp = (space, distance) => Math.max(margin, Math.min(space - margin, distance));
      element.style.setProperty('--float-right', `${clamp(right, anchor.right)}px`);
      element.style.setProperty('--float-bottom', `${element === popover ? anchor.bottom : clamp(bottom, anchor.bottom)}px`);
    }
  }

  function place(element, left, top) {
    const { right, bottom } = available(element);
    const composerGrowth = element === popover ? element.offsetHeight - baseHeight() : 0;
    anchor = {
      right: Math.max(margin, Math.min(right - margin, right - left)),
      bottom: Math.max(margin, Math.min(bottom - margin, bottom - top) + composerGrowth),
    };
    keepInView();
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
    putStored(localStorage, sizeKey, { width: popover.offsetWidth, height: baseHeight() });
  }

  const preferred = getStored(localStorage, sizeKey, null);
  if (preferred) resize(preferred.width, preferred.height);

  function bindMove(surface, element) {
    surface.addEventListener('pointerdown', event => {
      if (element.hidden || element.inert || event.button !== 0 || gesture) return;
      if (element === popover && event.target.closest('button')) return;
      draggedLauncher = false;
      const bounds = element.getBoundingClientRect();
      surface.setPointerCapture(event.pointerId);
      gesture = {
        element, id: event.pointerId, x: event.clientX, y: event.clientY,
        left: bounds.left, top: bounds.top,
      };
    });
    surface.addEventListener('pointermove', event => {
      if (gesture?.id !== event.pointerId || gesture.element !== element) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!element.hasAttribute('data-moving') && Math.hypot(dx, dy) < 5) return;
      element.dataset.moving = '';
      place(element, gesture.left + dx, gesture.top + dy);
    });
    surface.addEventListener('lostpointercapture', event => {
      if (gesture?.id !== event.pointerId || gesture.element !== element) return;
      gesture = null;
      if (!element.hasAttribute('data-moving')) return;
      delete element.dataset.moving;
      draggedLauncher = element === launcher;
      putStored(localStorage, positionKey, anchor);
    });
  }

  bindMove(header, popover);
  bindMove(launcher, launcher);
  launcher.addEventListener('click', event => {
    if (draggedLauncher && event.detail !== 0) event.stopImmediatePropagation();
    draggedLauncher = false;
  }, { capture: true });

  const launcherDirections = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
  launcher.addEventListener('keydown', event => {
    const delta = launcherDirections[event.key];
    if (!delta) return;
    event.preventDefault();
    const bounds = launcher.getBoundingClientRect();
    place(launcher, bounds.left + delta[0], bounds.top + delta[1]);
    putStored(localStorage, positionKey, anchor);
  });

  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || gesture) return;
    handle.setPointerCapture(event.pointerId);
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      width: popover.offsetWidth, height: baseHeight(),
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
    resize(popover.offsetWidth + delta[0], baseHeight() + delta[1]);
    saveSize();
  });
  handle.addEventListener('click', event => {
    if (event.detail !== 0) return;
    resize();
    putStored(localStorage, sizeKey, null);
  });
  window.addEventListener('resize', keepInView);
  keepInView();
  return keepInView;
}

export function createChatLayout(chat, dashboard) {
  const popover = byId('chat-popover');
  const split = byId('chat-split');
  const panel = byId('assistant');
  const page = byId('chat-page');
  const overview = byId('overview-page');
  const tabs = document.querySelector('.top-tabs');
  const navLinks = [...tabs.querySelectorAll('.nav-link')];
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
  let viewMotion = null;
  const keepFloatingChatInView = enableFloatingChat(popover, launcher, panel.querySelector('.assistant-header'), chat);
  const input = byId('chat-input');

  function syncDraftGrowth(height = input.getBoundingClientRect().height) {
    if (!height) return;
    const growth = Math.max(0, height - parseFloat(getComputedStyle(input).minBlockSize));
    for (const pane of [popover, split, page]) pane.style.setProperty('--draft-growth', `${growth}px`);
  }
  new ResizeObserver(([entry]) => syncDraftGrowth(entry.borderBoxSize[0].blockSize)).observe(input, { box: 'border-box' });

  function positionIndicator() {
    const active = navLinks.find(link => link.hasAttribute('aria-current'));
    if (!active) return;
    tabs.style.setProperty('--tab-start', `${active.offsetLeft}px`);
    tabs.style.setProperty('--tab-width', `${active.offsetWidth}px`);
    tabs.dataset.indicator = '';
  }
  const tabResize = new ResizeObserver(positionIndicator);
  for (const link of navLinks) tabResize.observe(link);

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
    syncDraftGrowth();
    keepFloatingChatInView();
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

  function showRoute({ focus, slide, keepChat }) {
    if (!keepChat) detachChat();
    animation?.cancel();
    viewMotion?.cancel();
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
    document.title = full ? 'Sphere · Chat' : 'Sphere · Overview';
    for (const link of navLinks) {
      const current = (link.pathname === '/chat') === full;
      if (current && !link.hasAttribute('aria-current')) link.setAttribute('aria-current', 'page');
      else if (!current) link.removeAttribute('aria-current');
    }
    positionIndicator();
    if (slide && !reduceMotion.matches && (leavingOverview || returningToOverview)) {
      viewMotion = (full ? page : overview).animate([
        { opacity: .65, translate: full ? '16px' : '-16px' }, { opacity: 1, translate: '0px' },
      ], { duration: 210, easing: 'cubic-bezier(.2,.7,.25,1)' });
    }
    if (full) {
      chat.restoreViewport();
      markRead();
    }
    if (focus) (full ? heading : byId('overview-title')).focus({ preventScroll: true });
    document.dispatchEvent(new Event('salesroom:route'));
  }

  function navigate(path, focus = true, slide = false) {
    if (path !== location.pathname + location.search + location.hash) history.pushState(null, '', path);
    restoreRoute(focus, slide);
  }

  launcher.addEventListener('click', () => {
    if (unread) chat.openInsights();
    openPane(popover, launcher);
  });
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

  function showTransactions() {
    const target = byId('transactions-heading');
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  }

  panel.addEventListener('salesroom:view-transactions', event => {
    navigate(event.detail, false);
  });
  panel.addEventListener('salesroom:chat-filtered', () => {
    if (popover.hidden) return;
    const target = byId('transactions-heading');
    const { top, bottom } = target.getBoundingClientRect();
    if (top < 0 || bottom > innerHeight) {
      target.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'instant' : 'smooth' });
    }
  });

  for (const link of document.querySelectorAll('[data-workspace-link]')) {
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
  function restoreRoute(focus = false, slide = false) {
    const filters = location.pathname === '/' && transactionViewFilters(location.search);
    showRoute({ focus: focus && !filters, slide, keepChat: Boolean(filters) && page.hidden });
    if (filters) {
      dashboard.setFilters(filters);
      showTransactions();
    }
    if (location.pathname === '/transactions/new') {
      openPane(popover, newTransaction);
      chat.openTransaction();
    }
  }

  window.addEventListener('popstate', () => restoreRoute(true, true));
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
