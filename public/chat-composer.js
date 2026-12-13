import { icon, safe } from './ui.js';

export function componentChip(label, symbol, removable = false) {
  const remove = removable ? `<button type="button" class="bare-icon ds-focus" data-remove-chip
    aria-label="${safe(`Remove ${label}`)}">${icon('close')}</button>` : '';
  return `<span class="component-chip"${removable ? ' contenteditable="false"' : ''}>
    <span class="component-icon">${icon(symbol || 'stack')}</span><strong title="${safe(label)}">${safe(label)}</strong>${remove}</span>`;
}

export function createComposer(input, { onChange, pasteParts }) {
  const chips = new WeakMap();
  let lastCaret = null;

  function nodeFor(part) {
    if (typeof part === 'string') return document.createTextNode(part);
    const label = part.kind === 'file' ? part.file.name : part.context.label || part.context.question;
    const template = document.createElement('template');
    template.innerHTML = componentChip(label, part.kind === 'file' ? 'file' : part.context.icon, true);
    const node = template.content.firstElementChild;
    chips.set(node, part);
    return node;
  }

  function read() {
    const parts = [];
    function append(text) {
      const end = parts.length - 1;
      if (typeof parts[end] === 'string') parts[end] += text;
      else if (text) parts.push(text);
    }
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) return append(node.data);
      if (chips.has(node)) {
        parts.push(chips.get(node));
        return;
      }
      if (node.nodeName === 'BR') return append('\n');
      if (node !== input && ['DIV', 'P'].includes(node.nodeName) && parts.length &&
          !(typeof parts.at(-1) === 'string' && parts.at(-1).endsWith('\n'))) append('\n');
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
    if (!selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return input.contains(range.commonAncestorContainer) ? range.cloneRange() : null;
  }

  function rangeAt(point) {
    if (!point) return null;
    const position = document.caretPositionFromPoint?.(point.x, point.y);
    if (position) {
      const range = document.createRange();
      range.setStart(position.offsetNode, position.offset);
      return range;
    }
    return document.caretRangeFromPoint?.(point.x, point.y) ?? null;
  }

  function placeCaret(range) {
    input.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    lastCaret = range.cloneRange();
  }

  function insert(parts, { point, replaceSelection = false } = {}) {
    if (!parts.length) return;
    if (input.hasAttribute('data-empty') && input.hasChildNodes()) {
      input.replaceChildren();
      lastCaret = null;
    }
    let range = rangeAt(point);
    if (!range || !input.contains(range.commonAncestorContainer)) range = activeRange() ?? lastCaret?.cloneRange();
    if (!range || !input.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(input);
      range.collapse(false);
    }
    if (replaceSelection) range.deleteContents();
    else range.collapse(false);
    const container = range.startContainer;
    const chip = (container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement)?.closest('[contenteditable=false]');
    if (chip && input.contains(chip)) range.setStartAfter(chip);

    const fragment = document.createDocumentFragment();
    for (const part of parts) fragment.append(nodeFor(part));
    const end = fragment.lastChild;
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
    const text = event.clipboardData.getData('text/plain');
    if (text) insert(pasteParts(text), { replaceSelection: true });
  });
  input.addEventListener('drop', event => {
    if (event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const text = event.dataTransfer.getData('text/plain');
    if (text) insert([text], { point: { x: event.clientX, y: event.clientY } });
  });
  input.addEventListener('click', event => {
    const button = event.target.closest('[data-remove-chip]');
    if (!button) return;
    const chip = button.closest('.component-chip');
    const range = document.createRange();
    range.setStartBefore(chip);
    chip.remove();
    placeCaret(range);
    sync();
  });

  return {
    insert,
    render(parts) {
      input.replaceChildren(...parts.map(nodeFor));
      input.toggleAttribute('data-empty', parts.length === 0);
      lastCaret = null;
    },
  };
}
