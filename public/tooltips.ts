import { byId } from './ui.ts';

const controls = '[data-tooltip], [title], .icon-button[aria-label], .bare-icon[aria-label], .send-button, .select-trigger';

export function installTooltips() {
  const element = byId('control-tooltip');
  if (!element) return;
  const tooltip = element;
  let trigger: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const controlFor = (target: EventTarget | null) => target instanceof Element
    ? target.closest<HTMLElement>(controls) : null;

  function hide() {
    clearTimeout(timer);
    if (trigger) {
      const describedBy = (trigger.getAttribute('aria-describedby') || '').split(' ')
        .filter(id => id && id !== tooltip.id).join(' ');
      if (describedBy) trigger.setAttribute('aria-describedby', describedBy);
      else trigger.removeAttribute('aria-describedby');
    }
    tooltip.hidden = true;
    trigger = null;
  }

  function show(control: HTMLElement) {
    const text = control.dataset.tooltip || control.getAttribute('aria-label');
    if (!text || !control.isConnected || !control.getClientRects().length) return hide();
    const beside = control.hasAttribute('data-tooltip-side');
    tooltip.textContent = text;
    tooltip.style.inlineSize = beside ? 'max-content' : '';
    tooltip.style.maxInlineSize = '';
    tooltip.style.overflowWrap = beside ? 'anywhere' : '';
    tooltip.hidden = false;
    const aboveAnchor = byId(control.dataset.tooltipAbove);
    const box = (aboveAnchor ?? control).getBoundingClientRect();
    const margin = 8;
    const viewportWidth = document.documentElement.clientWidth;
    let left;
    let top;
    if (beside) {
      const gap = 8;
      const rightRoom = viewportWidth - box.right - margin - gap;
      const leftRoom = box.left - margin - gap;
      const onRight = rightRoom >= tooltip.offsetWidth || (leftRoom < tooltip.offsetWidth && rightRoom >= leftRoom);
      const room = onRight ? rightRoom : leftRoom;
      if (room < 64) return hide();
      if (room < tooltip.offsetWidth) tooltip.style.maxInlineSize = `${room}px`;
      left = onRight ? box.right + gap : box.left - gap - tooltip.offsetWidth;
      top = Math.min((box.top + box.bottom - tooltip.offsetHeight) / 2, innerHeight - tooltip.offsetHeight - margin);
    } else {
      left = Math.max(margin, Math.min((box.left + box.right - tooltip.offsetWidth) / 2,
        viewportWidth - tooltip.offsetWidth - margin));
      const below = box.bottom + 6;
      const above = box.top - tooltip.offsetHeight - 6;
      top = aboveAnchor || below + tooltip.offsetHeight > innerHeight - margin ? above : below;
    }
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(margin, top)}px`;
    const name = control.getAttribute('aria-label') ?? (beside ? control.textContent?.trim() : null);
    if (text !== name) {
      const describedBy = control.getAttribute('aria-describedby');
      control.setAttribute('aria-describedby', [describedBy, tooltip.id].filter(Boolean).join(' '));
    }
  }

  function enter(control: HTMLElement | null, delay: number) {
    if (!control || control === trigger) return;
    hide();
    if (control.closest('dialog')) return;
    const title = control.getAttribute('title');
    if (title) {
      control.dataset.tooltip = title;
      control.removeAttribute('title');
    }
    const text = control.dataset.tooltip || control.getAttribute('aria-label');
    if (!text) return;
    trigger = control;
    if (delay) timer = setTimeout(() => show(control), Number(control.dataset.tooltipHoverDelay ?? delay));
    else show(control);
  }

  function leave(event: PointerEvent | FocusEvent) {
    if (!(event.target instanceof Node) || !trigger?.contains(event.target)) return;
    const next = event.relatedTarget;
    if (next instanceof Node && (trigger.contains(next) || tooltip.contains(next))) return;
    if (event.type === 'focusout' || tooltip.hidden) hide();
    else timer = setTimeout(hide, 100);
  }

  document.addEventListener('pointerover', event => {
    if (event.pointerType !== 'touch' && !event.buttons) enter(controlFor(event.target), 360);
  });
  document.addEventListener('pointerout', leave);
  tooltip.addEventListener('pointerenter', () => clearTimeout(timer));
  tooltip.addEventListener('pointerleave', event => {
    if (!(event.relatedTarget instanceof Node && trigger?.contains(event.relatedTarget))) hide();
  });
  document.addEventListener('focusin', event => {
    if (event.target instanceof Element && event.target.matches(':focus-visible')) enter(controlFor(event.target), 0);
  });
  document.addEventListener('focusout', leave);
  document.addEventListener('pointerdown', hide, { capture: true });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') hide();
  }, { capture: true });
  document.addEventListener('scroll', hide, { capture: true, passive: true });
  window.addEventListener('resize', hide);
}
