import { icon, safe } from './ui.ts';
import type { ChatFile } from '../shared/chat-files.ts';
import type { DragContext } from './context-drag.ts';

export type ChatContext = DragContext & { chartPoint?: string };
export type ChatDraftPart = string | { kind: 'file'; file: ChatFile } | { kind: 'component'; context: ChatContext };
type Point = { x: number; y: number };
type ComposerActions = { onChange(draft: ChatDraftPart[]): void; pasteParts(text: string): ChatDraftPart[] };

export function componentChip(label: string, symbol?: string, removable = false) {
  const remove = removable ? `<button type="button" class="bare-icon ds-focus" data-remove-chip
    aria-label="${safe(`Remove ${label}`)}">${icon('close')}</button>` : '';
  return `<span class="component-chip"${removable ? ' contenteditable="false"' : ''}>
    <span class="component-icon">${icon(symbol || 'stack')}</span><strong title="${safe(label)}">${safe(label)}</strong>${remove}</span>`;
}

export function createComposer(input: HTMLElement, { onChange, pasteParts }: ComposerActions) {
  const chips = new WeakMap<Node, Exclude<ChatDraftPart, string>>();
  let lastCaret: Range | null = null;

  function nodeFor(part: ChatDraftPart) {
    if (typeof part === 'string') return document.createTextNode(part);
    const label = part.kind === 'file' ? part.file.name : part.context.label || part.context.question;
    const template = document.createElement('template');
    template.innerHTML = componentChip(label, part.kind === 'file' ? 'file' : part.context.icon, true);
    const node = template.content.firstElementChild!;
    chips.set(node, part);
    return node;
  }

  function read() {
    const parts: ChatDraftPart[] = [];
    function append(text: string) {
      const end = parts.length - 1;
      if (typeof parts[end] === 'string') parts[end] += text;
      else if (text) parts.push(text);
    }
    function visit(node: Node) {
      if (node instanceof Text) return append(node.data);
      const chip = chips.get(node);
      if (chip) {
        parts.push(chip);
        return;
      }
      if (node.nodeName === 'BR') return append('\n');
      const previous = parts.at(-1);
      if (node !== input && ['DIV', 'P'].includes(node.nodeName) && parts.length &&
          !(typeof previous === 'string' && previous.endsWith('\n'))) append('\n');
      for (const child of node.childNodes) visit(child);
    }
    visit(input);
    const tail = parts.at(-1);
    if (tail === '\n' && parts.length === 1) return [];
    return parts;
  }

  function sync() {
    const draft = read();
    input.toggleAttribute('data-empty', draft.length === 0);
    onChange(draft);
  }

  function activeRange() {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return input.contains(range.commonAncestorContainer) ? range.cloneRange() : null;
  }

  function rangeAt(point?: Point) {
    if (!point) return null;
    const position = document.caretPositionFromPoint?.(point.x, point.y);
    if (position) {
      const range = document.createRange();
      range.setStart(position.offsetNode, position.offset);
      return range;
    }
    const legacyDocument: Document & { caretRangeFromPoint?(x: number, y: number): Range | null } = document;
    return legacyDocument.caretRangeFromPoint?.(point.x, point.y) ?? null;
  }

  function placeCaret(range: Range) {
    input.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    lastCaret = range.cloneRange();
  }

  function insert(parts: ChatDraftPart[], { point, replaceSelection = false }: { point?: Point; replaceSelection?: boolean } = {}) {
    if (!parts.length) return;
    if (input.hasAttribute('data-empty') && input.hasChildNodes()) {
      input.replaceChildren();
      lastCaret = null;
    }
    let range = rangeAt(point);
    if (!range || !input.contains(range.commonAncestorContainer)) range = activeRange() ?? lastCaret?.cloneRange() ?? null;
    if (!range || !input.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(input);
      range.collapse(false);
    }
    if (replaceSelection) range.deleteContents();
    else range.collapse(false);
    const container = range.startContainer;
    const chip = (container instanceof Element ? container : container.parentElement)?.closest('[contenteditable=false]');
    if (chip && input.contains(chip)) range.setStartAfter(chip);

    const fragment = document.createDocumentFragment();
    for (const part of parts) fragment.append(nodeFor(part));
    const end = fragment.lastChild;
    if (!end) return;
    range.insertNode(fragment);
    range.setStartAfter(end);
    range.collapse(true);
    placeCaret(range);
    sync();
  }

  input.addEventListener('input', sync);
  document.addEventListener('selectionchange', () => {
    const range = activeRange();
    if (range) lastCaret = range;
  });
  input.addEventListener('paste', event => {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain');
    if (text) insert(pasteParts(text), { replaceSelection: true });
  });
  input.addEventListener('drop', event => {
    if (!event.dataTransfer || event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const text = event.dataTransfer.getData('text/plain');
    if (text) insert([text], { point: { x: event.clientX, y: event.clientY } });
  });
  input.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('[data-remove-chip]');
    if (!button) return;
    const chip = button.closest('.component-chip');
    if (!chip) return;
    const range = document.createRange();
    range.setStartBefore(chip);
    chip.remove();
    placeCaret(range);
    sync();
  });

  return {
    insert,
    render(parts: ChatDraftPart[]) {
      input.replaceChildren(...parts.map(nodeFor));
      input.toggleAttribute('data-empty', parts.length === 0);
      lastCaret = null;
    },
  };
}
