import { transactionViewFilters } from '../shared/filters.ts';
import { icon, localDateTime, money, safe } from './ui.js';

const updatePreview = new WeakMap();
const minorWords = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);

function previewTitle(label) {
  const words = label.split(/\s+/);
  return words.map((word, index) => {
    if (word !== word.toLowerCase() || (index > 0 && index < words.length - 1 && minorWords.has(word))) return word;
    return word.replace(/^\p{Ll}/u, first => first.toUpperCase());
  }).join(' ');
}
if (HTMLElement.prototype.hidePopover) {
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const popup = document.querySelector('.reply-source-hover:popover-open');
    if (!popup) return;
    const focusedInside = popup.contains(document.activeElement);
    popup.hidePopover();
    if (focusedInside) popup.parentElement.querySelector('button')?.focus({ preventScroll: true });
    event.preventDefault();
  }, { capture: true });
  document.addEventListener('scroll', event => {
    if (event.target instanceof Element && event.target.closest('.reply-source-hover')) return;
    document.querySelector('.reply-source-hover:popover-open')?.hidePopover();
  }, { capture: true, passive: true });
}

document.addEventListener('salesroom:transactions-updated', () => {
  for (const panel of document.querySelectorAll('.reply-source-preview:not([hidden]):not([popover])')) {
    updatePreview.get(panel)?.();
  }
});

export function transactionViewLink(href, label, accessibleName = label) {
  return `<a class="reply-table-link ds-focus" data-chat-topic="the transaction table" data-transaction-view
    href="${safe(href)}" aria-label="${safe(accessibleName)}"><span>${safe(label)}</span>${icon('right')}</a>`;
}

function populate(panel, rows, name, href) {
  let content;
  if (!rows) content = '<p class="reply-source-summary">Loading current transactions…</p>';
  else if (!rows.length) content = '<p class="reply-source-summary">No current transactions match these filters.</p>';
  else {
    content = `<div class="reply-source-table"><table aria-label="Preview of ${safe(name)}">
        <thead><tr><th scope="col">Client</th><th scope="col">Recorded Amount</th><th scope="col">Sales Rep</th></tr></thead>
        <tbody>${rows.map(row => `<tr><td>${safe(row.customer)}<time datetime="${safe(row.date)}">${safe(localDateTime(row.date))}</time></td>
          <td>${safe(money(row.amountCents, row.currency, 2))} <small>${safe(row.currency)}</small></td><td>${safe(row.rep)}</td></tr>`).join('')}</tbody>
      </table></div>`;
  }
  const accessibleName = `View All ${name.replace(/^view /i, '')}`;
  content += `<div class="reply-source-footer">${transactionViewLink(href, 'View All', accessibleName)}</div>`;
  if (panel.innerHTML !== content) panel.innerHTML = content;
}

function addHoverPreview(group, trigger, refresh) {
  if (!matchMedia('(hover: hover)').matches || !HTMLElement.prototype.showPopover) return;
  const popup = document.createElement('div');
  popup.className = 'reply-source-preview reply-source-hover';
  popup.popover = 'auto';
  group.append(popup);

  let timer;
  const hide = () => {
    clearTimeout(timer);
    if (popup.matches(':popover-open')) popup.hidePopover();
  };
  const scheduleHide = () => {
    clearTimeout(timer);
    timer = setTimeout(hide, 120);
  };
  trigger.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!trigger.isConnected || trigger.getAttribute('aria-expanded') === 'true') return;
      refresh(popup);
      popup.showPopover();
      const anchor = trigger.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = popup;
      popup.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
      popup.style.top = `${anchor.bottom + height + 15 <= window.innerHeight ? anchor.bottom + 6 : Math.max(8, anchor.top - height - 6)}px`;
    }, 220);
  });
  trigger.addEventListener('pointerleave', scheduleHide);
  trigger.addEventListener('click', hide);

  popup.addEventListener('pointerenter', () => clearTimeout(timer));
  popup.addEventListener('pointerleave', () => {
    if (!popup.contains(document.activeElement)) scheduleHide();
  });
  popup.addEventListener('focusin', () => clearTimeout(timer));
  popup.addEventListener('focusout', event => {
    if (!popup.contains(event.relatedTarget)) scheduleHide();
  });
  popup.addEventListener('click', event => {
    if (event.target.closest('a[href]')) queueMicrotask(hide);
  });
}

export function addTransactionPreviews(body, previewTransactions) {
  const sources = new Set();
  for (const link of body.querySelectorAll('a[href]')) {
    let url;
    try {
      url = new URL(link.getAttribute('href'), document.baseURI);
    } catch {
      continue;
    }
    if (url.origin !== location.origin || url.pathname !== '/') continue;
    const filters = transactionViewFilters(url.search);
    if (!filters || filters.transactionId || (link.target && link.target !== '_self') || link.hasAttribute('download')) continue;
    const name = link.textContent.trim();
    if (sources.has(url.search)) {
      link.replaceWith(document.createTextNode(name));
      continue;
    }
    sources.add(url.search);

    const group = document.createElement('span');
    group.className = 'reply-source-link';
    link.replaceWith(group);
    const button = document.createElement('button');
    button.type = 'button';
    const label = name.replace(/^view /i, '');
    button.className = 'reply-source-toggle ds-focus';
    button.setAttribute('aria-label', `Preview ${label.toLowerCase()}`);
    button.innerHTML = `<span>${safe(previewTitle(label))}</span>${icon('chevron-right')}`;
    group.append(button);

    const inline = document.createElement('div');
    inline.className = 'reply-source-preview';
    inline.id = `transaction-preview-${crypto.randomUUID()}`;
    button.setAttribute('aria-controls', inline.id);
    const paragraph = group.closest('p');
    if (paragraph) paragraph.after(inline);
    else group.parentElement.append(inline);
    const href = url.pathname + url.search + url.hash;
    const refresh = panel => populate(panel, previewTransactions(filters), name, href);
    updatePreview.set(inline, () => refresh(inline));
    const setOpen = open => {
      inline.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (open) refresh(inline);
    };
    setOpen(sources.size === 1);
    button.addEventListener('click', () => setOpen(inline.hidden));
    addHoverPreview(group, button, refresh);
  }
}
