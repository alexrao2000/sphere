import { byId } from './ui.js';

const controls = '[data-tooltip], [title], .icon-button[aria-label], .bare-icon[aria-label], .send-button, .select-trigger';

export function installTooltips() {
  const tooltip = byId('control-tooltip');
  let trigger;
  let timer;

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

  function show(control, text) {
    if (!control.isConnected || !control.getClientRects().length) return hide();
    tooltip.textContent = text;
    tooltip.hidden = false;
    const box = control.getBoundingClientRect();
    const margin = 8;
    const left = Math.max(margin, Math.min((box.left + box.right - tooltip.offsetWidth) / 2,
      document.documentElement.clientWidth - tooltip.offsetWidth - margin));
    const below = box.bottom + 6;
    const top = below + tooltip.offsetHeight <= innerHeight - margin ? below : box.top - tooltip.offsetHeight - 6;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(margin, top)}px`;
    if (text !== control.getAttribute('aria-label')) {
      const describedBy = control.getAttribute('aria-describedby');
      control.setAttribute('aria-describedby', [describedBy, tooltip.id].filter(Boolean).join(' '));
    }
  }

  function enter(control, delay) {
    if (!control || control === trigger) return;
    hide();
    const title = control.getAttribute('title');
    if (title) {
      control.dataset.tooltip = title;
      control.removeAttribute('title');
    }
    const text = control.dataset.tooltip || control.getAttribute('aria-label');
    if (!text) return;
    trigger = control;
    if (delay) timer = setTimeout(() => show(control, text), delay);
    else show(control, text);
  }

  function leave(event) {
    if (!trigger?.contains(event.target)) return;
    const next = event.relatedTarget;
    if (next instanceof Node && (trigger.contains(next) || tooltip.contains(next))) return;
    if (event.type === 'focusout' || tooltip.hidden) hide();
    else timer = setTimeout(hide, 100);
  }

  document.addEventListener('pointerover', event => {
    if (event.pointerType !== 'touch' && !event.buttons) enter(event.target.closest(controls), 360);
  });
  document.addEventListener('pointerout', leave);
  tooltip.addEventListener('pointerenter', () => clearTimeout(timer));
  tooltip.addEventListener('pointerleave', event => {
    if (!(event.relatedTarget instanceof Node && trigger?.contains(event.relatedTarget))) hide();
  });
  document.addEventListener('focusin', event => {
    if (event.target.matches(':focus-visible')) enter(event.target.closest(controls), 0);
  });
  document.addEventListener('focusout', leave);
  document.addEventListener('pointerdown', hide, { capture: true });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') hide();
  }, { capture: true });
  document.addEventListener('scroll', hide, { capture: true, passive: true });
  window.addEventListener('resize', hide);
}
