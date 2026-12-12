import { icon } from './ui.js';

const dropSelector = '#assistant, #open-assistant';
const claimedPointers = new WeakSet();

export function bindContextSource(element, contextFor, onDrop, { touch = false } = {}) {
  element.addEventListener('pointerdown', event => {
    if (event.button !== 0 || claimedPointers.has(event) || (!touch && event.pointerType === 'touch')) return;
    const context = contextFor(event.target);
    if (!context) return;
    claimedPointers.add(event);
    const session = new AbortController();
    const { signal } = session;
    const source = event.target.closest('button, a, td, th, label, h1, h2') ?? event.target;
    const origin = { x: event.clientX, y: event.clientY, id: event.pointerId };
    let ghost;
    let target;

    function finish(event) {
      if (event.pointerId !== origin.id) return;
      const underPointer = document.elementFromPoint(event.clientX, event.clientY);
      const destination = event.type === 'pointerup' && underPointer?.closest(dropSelector);
      session.abort();
      ghost?.remove();
      target?.classList.remove('can-drop');
      if (!ghost) return;
      document.body.removeAttribute('data-context-drag');
      if (source.contains(underPointer)) {
        const clickGuard = new AbortController();
        source.addEventListener('click', click => {
          click.preventDefault();
          click.stopImmediatePropagation();
        }, { capture: true, once: true, signal: clickGuard.signal });
        setTimeout(() => clickGuard.abort(), 180);
      }
      if (destination) {
        const dropPoint = underPointer.closest('#chat-input') && { x: event.clientX, y: event.clientY };
        onDrop(dropPoint ? { ...context, dropPoint } : context);
      }
    }

    window.addEventListener('pointermove', event => {
      if (event.pointerId !== origin.id) return;
      if (!ghost && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 7) return;
      if (!ghost) {
        ghost = document.createElement('div');
        ghost.className = 'context-ghost';
        const mark = document.createElement('span');
        mark.className = 'component-icon';
        mark.innerHTML = icon(context.icon || 'stack');
        const label = document.createElement('strong');
        label.textContent = context.label || context.question;
        ghost.append(mark, label);
        document.body.append(ghost);
        document.body.dataset.contextDrag = '';
      }
      const next = document.elementFromPoint(event.clientX, event.clientY)?.closest(dropSelector);
      if (next !== target) {
        target?.classList.remove('can-drop');
        target = next;
        target?.classList.add('can-drop');
      }
      ghost.style.left = `${Math.max(6, Math.min(event.clientX + 12, innerWidth - ghost.offsetWidth - 6))}px`;
      ghost.style.top = `${Math.max(6, event.clientY - 34)}px`;
    }, { signal });
    window.addEventListener('pointerup', finish, { signal });
    window.addEventListener('pointercancel', finish, { signal });
    element.addEventListener('dragstart', event => event.preventDefault(), { signal });
  });
}
