import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { Transaction } from '../shared/money.ts';
import { transactionViewFilters, type TransactionFilters } from '../shared/filters.ts';
import { Icon } from './icon.tsx';
import { icon, localDateTime, money, safe } from './ui.ts';

type PreviewTransactions = (filters: TransactionFilters) => readonly Transaction[] | null;
const updatePreview = new WeakMap<HTMLElement, () => void>();
const previewRoots = new WeakMap<HTMLElement, Root>();

export function unmountTransactionPreviews(container: ParentNode) {
  for (const panel of container.querySelectorAll<HTMLElement>('.reply-source-preview')) {
    previewRoots.get(panel)?.unmount();
    previewRoots.delete(panel);
    updatePreview.delete(panel);
  }
}
const minorWords = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);

function previewTitle(label: string) {
  const words = label.split(/\s+/);
  return words.map((word, index) => {
    if (word !== word.toLowerCase() || (index > 0 && index < words.length - 1 && minorWords.has(word))) return word;
    return word.replace(/^\p{Ll}/u, first => first.toUpperCase());
  }).join(' ');
}
if (typeof HTMLElement.prototype.hidePopover === 'function') {
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const popup = document.querySelector<HTMLElement>('.reply-source-hover:popover-open');
    if (!popup) return;
    const focusedInside = popup.contains(document.activeElement);
    popup.hidePopover();
    if (focusedInside) popup.parentElement?.querySelector('button')?.focus({ preventScroll: true });
    event.preventDefault();
  }, { capture: true });
  document.addEventListener('scroll', event => {
    if (event.target instanceof Element && event.target.closest('.reply-source-hover')) return;
    document.querySelector<HTMLElement>('.reply-source-hover:popover-open')?.hidePopover();
  }, { capture: true, passive: true });
}

document.addEventListener('salesroom:transactions-updated', () => {
  for (const panel of document.querySelectorAll<HTMLElement>('.reply-source-preview:not([hidden]):not([popover])')) {
    updatePreview.get(panel)?.();
  }
});

export function TransactionViewLink({ href, label, accessibleName = label }: {
  href: string; label: string; accessibleName?: string;
}) {
  return <a className="reply-table-link ds-focus" data-chat-topic="the transaction table" data-transaction-view=""
    href={href} aria-label={accessibleName}><span>{label}</span><Icon name="right" /></a>;
}

function TransactionPreview({ rows, name, href }: { rows: readonly Transaction[] | null; name: string; href: string }) {
  const accessibleName = `View All ${name.replace(/^view /i, '')}`;
  return <>
    {rows?.length ? <div className="reply-source-table">
      <table aria-label={`Preview of ${name}`}>
        <thead><tr><th scope="col">Client</th><th scope="col">Recorded Amount</th><th scope="col">Sales Rep</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td>{row.customer}<time dateTime={row.date}>{localDateTime(row.date)}</time></td>
          <td>{money(row.amountCents, row.currency, 2)} <small>{row.currency}</small></td>
          <td>{row.rep}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="reply-source-summary">
      {rows ? 'No current transactions match these filters.' : 'Loading current transactions…'}
    </p>}
    <div className="reply-source-footer">
      <TransactionViewLink href={href} label="View All" accessibleName={accessibleName} />
    </div>
  </>;
}

function populate(panel: HTMLElement, rows: readonly Transaction[] | null, name: string, href: string) {
  let root = previewRoots.get(panel);
  if (!root) {
    root = createRoot(panel);
    previewRoots.set(panel, root);
  }
  const preview = root;
  flushSync(() => preview.render(<TransactionPreview rows={rows} name={name} href={href} />));
}

function addHoverPreview(group: HTMLElement, trigger: HTMLButtonElement, refresh: (panel: HTMLElement) => void) {
  if (!matchMedia('(hover: hover)').matches || typeof HTMLElement.prototype.showPopover !== 'function') return;
  const popup = document.createElement('div');
  popup.className = 'reply-source-preview reply-source-hover';
  popup.popover = 'auto';
  group.append(popup);

  let timer: ReturnType<typeof setTimeout> | undefined;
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
    if (!(event.relatedTarget instanceof Node) || !popup.contains(event.relatedTarget)) scheduleHide();
  });
  popup.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('a[href]')) queueMicrotask(hide);
  });
}

export function addTransactionPreviews(body: HTMLElement, previewTransactions: PreviewTransactions) {
  const sources = new Set();
  for (const link of body.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    let url;
    try {
      url = new URL(link.href, document.baseURI);
    } catch {
      continue;
    }
    if (url.origin !== location.origin || url.pathname !== '/') continue;
    const filters = transactionViewFilters(url.search);
    if (!filters || filters.transactionId || (link.target && link.target !== '_self') || link.hasAttribute('download')) continue;
    const name = link.textContent?.trim() ?? '';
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
    else group.parentElement?.append(inline);
    const href = url.pathname + url.search + url.hash;
    const refresh = (panel: HTMLElement) => populate(panel, previewTransactions(filters), name, href);
    updatePreview.set(inline, () => refresh(inline));
    const setOpen = (open: boolean) => {
      inline.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (open) refresh(inline);
    };
    setOpen(sources.size === 1);
    button.addEventListener('click', () => setOpen(inline.hidden === true));
    addHoverPreview(group, button, refresh);
  }
}
