import { icon } from './ui.ts';

export interface DragContext {
  question: string;
  label?: string;
  scope?: string;
  icon?: string;
  transactionId?: string;
}

export type ContextDrop = DragContext & { fullChat?: boolean; dropPoint?: { x: number; y: number } };
type AlternateDestination = {
  finish(point: PointerEvent | null, commit: boolean): void;
  preview(point: PointerEvent, hasChatTarget: boolean): void;
};
type DragOptions = {
  touch?: boolean | ((target: Element) => boolean);
  alternateDrop?: (target: Element) => AlternateDestination | null | undefined;
};

const claimedPointers = new WeakSet<PointerEvent>();

export function bindContextSource<C extends DragContext>(
  element: HTMLElement | Document, contextFor: (element: Element) => C | null | undefined,
  onDrop: (context: C & ContextDrop) => unknown, { touch = false, alternateDrop }: DragOptions = {},
) {
  function startDrag(event: Event) {
    if (!(event instanceof PointerEvent)) return;
    const sourceTarget = event.target;
    if (!(sourceTarget instanceof Element)) return;
    const acceptsTouch = typeof touch === 'function' ? touch(sourceTarget) : touch;
    if (event.button !== 0 || claimedPointers.has(event) || (!acceptsTouch && event.pointerType === 'touch')) return;
    const found = contextFor(sourceTarget);
    if (!found) return;
    const context = found;
    claimedPointers.add(event);
    const session = new AbortController();
    const { signal } = session;
    const source = sourceTarget.closest('button, a, td, th, label, h1, h2, [data-chat-topic], [data-chat-deal]') ?? sourceTarget;
    const dropSelector = source.closest('#assistant') ? '#assistant .composer' : '#assistant, #open-assistant, #chat-tab';
    const origin = { x: event.clientX, y: event.clientY, id: event.pointerId };
    let ghost: HTMLDivElement | undefined;
    let target: Element | null = null;
    let alternate: AlternateDestination | null | undefined;

    function dropTargetAt(element: Element | null) {
      const candidate = element?.closest(dropSelector) ?? null;
      return candidate !== source ? candidate : null;
    }

    function finish(point: PointerEvent | null, commit: boolean) {
      const underPointer = point && document.elementFromPoint(point.clientX, point.clientY);
      const destination = commit ? dropTargetAt(underPointer) : null;
      session.abort();
      ghost?.remove();
      target?.classList.remove('can-drop');
      if (!ghost) return;
      document.body.removeAttribute('data-context-drag');
      if (alternate || destination || source.contains(underPointer)) {
        const clickGuard = new AbortController();
        const options = { capture: true, signal: clickGuard.signal };
        source.addEventListener('click', click => {
          if (!(click instanceof MouseEvent) || click.detail === 0) return;
          click.preventDefault();
          click.stopImmediatePropagation();
          clickGuard.abort();
        }, options);
        window.addEventListener('pointerdown', () => clickGuard.abort(), { ...options, once: true });
        setTimeout(() => clickGuard.abort(), 500);
      }
      alternate?.finish(point, commit && !destination);
      if (destination && point && underPointer) {
        const dropPoint = underPointer.closest('#chat-input') && { x: point.clientX, y: point.clientY };
        onDrop({ ...context, ...(dropPoint && { dropPoint }), ...(destination.id === 'chat-tab' && { fullChat: true }) });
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
        alternate = alternateDrop?.(sourceTarget);
      }
      const next = dropTargetAt(document.elementFromPoint(event.clientX, event.clientY));
      if (next !== target) {
        target?.classList.remove('can-drop');
        target = next;
        target?.classList.add('can-drop');
      }
      ghost.style.left = `${Math.max(6, Math.min(event.clientX + 12, innerWidth - ghost.offsetWidth - 6))}px`;
      ghost.style.top = `${Math.max(6, event.clientY - 34)}px`;
      alternate?.preview(event, Boolean(target));
    }, { signal });
    window.addEventListener('pointerup', event => {
      if (event.pointerId === origin.id) finish(event, true);
    }, { signal });
    window.addEventListener('pointercancel', event => {
      if (event.pointerId === origin.id) finish(event, false);
    }, { signal });
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !ghost) return;
      event.preventDefault();
      event.stopPropagation();
      finish(null, false);
    }, { signal, capture: true });
    window.addEventListener('blur', () => finish(null, false), { signal });
    element.addEventListener('dragstart', event => event.preventDefault(), { signal });
  }
  element.addEventListener('pointerdown', startDrag);
  return () => element.removeEventListener('pointerdown', startDrag);
}
