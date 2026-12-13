import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { Icon } from './icon.tsx';
import { icon, requireElement } from './ui.ts';
import { dropdownPlacement, matchingOptions } from './select-options.ts';

type Choice = { index: number; label: string; disabled: boolean };
type Picker = { select: HTMLSelectElement; trigger: HTMLButtonElement; name: string };

const menuId = 'sphere-select-menu';
const listId = 'sphere-select-options';
let menu: HTMLDivElement;
let search: HTMLInputElement;
let list: HTMLElement;
let empty: HTMLElement;
let optionsRoot: Root;
let picker: Picker | null = null;
let choices: Choice[] = [];
let activeIndex = -1;

function viewport() {
  const view = window.visualViewport;
  const top = view?.offsetTop ?? 0;
  return { top, bottom: top + (view?.height ?? innerHeight) };
}

function position() {
  if (!picker) return;
  const rect = picker.trigger.getBoundingClientRect();
  const bounds = viewport();
  if (!rect.width || rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
    close();
    return;
  }
  const desiredHeight = Math.min(312, 58 + Math.max(1, choices.length) * 33);
  const box = dropdownPlacement(rect, bounds, desiredHeight);
  menu.style.left = `${box.left}px`;
  menu.style.top = `${box.top}px`;
  menu.style.width = `${box.width}px`;
  menu.style.maxHeight = `${box.maxHeight}px`;
  menu.toggleAttribute('data-opens-up', box.opensUp);
}

function highlight(index: number, reveal = false) {
  activeIndex = index;
  for (const [i, element] of [...list.children].entries()) element.toggleAttribute('data-active', i === index);
  const option = list.children[index];
  if (!(option instanceof HTMLElement)) {
    search.removeAttribute('aria-activedescendant');
    return;
  }
  search.setAttribute('aria-activedescendant', option.id);
  if (reveal && option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
  if (reveal && option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
    list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }
}

function renderOptions(keepActive = false) {
  if (!picker) return;
  const { select } = picker;
  const previous = keepActive ? choices[activeIndex]?.index : undefined;
  choices = matchingOptions([...select.options].map(option => ({
    index: option.index,
    label: option.label,
    disabled: option.disabled || Boolean(option.closest<HTMLOptGroupElement>('optgroup')?.disabled),
  })), search.value);

  flushSync(() => optionsRoot.render(choices.map((choice, index) =>
    <div key={choice.index} id={`sphere-select-option-${index}`} className="select-option" data-option-index={index}
      role="option" aria-selected={choice.index === select.selectedIndex} aria-disabled={choice.disabled || undefined}>
      <span>{choice.label}</span><Icon name="check" className="select-check" />
    </div>,
  )));
  empty.hidden = choices.length > 0;
  if (!keepActive) list.scrollTop = 0;
  const selected = choices.findIndex(item => !item.disabled && item.index === (previous ?? select.selectedIndex));
  position();
  highlight(selected < 0 ? choices.findIndex(item => !item.disabled) : selected, true);
}

function close(returnFocus = false) {
  if (!picker) return;
  const { trigger } = picker;
  picker = null;
  trigger.setAttribute('aria-expanded', 'false');
  search.setAttribute('aria-expanded', 'false');
  search.removeAttribute('aria-activedescendant');
  menu.hidden = true;
  if (returnFocus && trigger.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
}

function choose(index: number) {
  if (!picker || !choices[index] || choices[index].disabled) return;
  const { select } = picker;
  const changed = select.selectedIndex !== choices[index].index;
  select.selectedIndex = choices[index].index;
  close(true);
  if (changed) {
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function open(next: Picker) {
  if (picker === next) {
    close(true);
    return;
  }
  close();
  picker = next;
  next.trigger.setAttribute('aria-expanded', 'true');
  menu.toggleAttribute('data-dark', Boolean(next.trigger.closest('.assistant')));
  search.value = '';
  search.setAttribute('aria-label', `Search ${next.name}`);
  search.setAttribute('aria-expanded', 'true');
  list.setAttribute('aria-label', next.name);
  menu.hidden = false;
  renderOptions();
  if (picker) search.focus({ preventScroll: true });
}

function attachMenu() {
  if (menu) return;
  menu = document.createElement('div');
  menu.id = menuId;
  menu.className = 'select-menu';
  menu.hidden = true;
  menu.innerHTML = `<div class="select-search">
    <span class="select-search-icon">${icon('search')}</span>
    <input type="search" class="ds-field" role="combobox" aria-autocomplete="list" aria-controls="${listId}"
      aria-expanded="false" placeholder="Search…" autocomplete="off" spellcheck="false">
  </div><div id="${listId}" class="select-options" role="listbox"></div>
  <p class="select-empty" role="status" hidden>No matches</p>`;
  document.body.append(menu);
  search = requireElement<HTMLInputElement>('input', menu);
  list = requireElement('.select-options', menu);
  optionsRoot = createRoot(list);
  empty = requireElement('.select-empty', menu);

  search.addEventListener('input', () => renderOptions());
  search.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      let next = activeIndex < 0 && step === -1 ? choices.length - 1 : activeIndex + step;
      while (next >= 0 && next < choices.length && choices[next].disabled) next += step;
      if (next >= 0 && next < choices.length) highlight(next, true);
    }
  });
  list.addEventListener('pointermove', event => {
    if (!(event.target instanceof Element)) return;
    const option = event.target.closest<HTMLElement>('[data-option-index]:not([aria-disabled])');
    if (event.pointerType === 'mouse' && option) highlight(Number(option.dataset.optionIndex));
  });
  list.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const option = event.target.closest<HTMLElement>('[data-option-index]');
    if (option) choose(Number(option.dataset.optionIndex));
  });
  function dismissOutside(event: Event) {
    if (picker && event.target instanceof Node && !menu.contains(event.target) && !picker.trigger.contains(event.target)) close();
  }
  document.addEventListener('pointerdown', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside);
  window.addEventListener('scroll', event => {
    if (picker && (!(event.target instanceof Node) || !menu.contains(event.target))) position();
  }, { capture: true, passive: true });
  window.addEventListener('resize', position);
  window.visualViewport?.addEventListener('resize', position);
  window.visualViewport?.addEventListener('scroll', position);
}

export function createSearchableSelect(select: HTMLSelectElement, { openOnLabel = false } = {}) {
  attachMenu();
  const label = select.labels?.[0];
  const name = (select.getAttribute('aria-label') || label?.textContent || select.name).trim();
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'ds-field ds-focus select-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', listId);
  trigger.title = select.title;
  trigger.innerHTML = `<span class="select-value"></span><span class="select-chevron">${icon('chevron-down')}</span>`;
  select.hidden = true;
  select.tabIndex = -1;
  select.parentElement?.append(trigger);
  const instance = { select, trigger, name };
  const value = requireElement('.select-value', trigger);
  let lastOptions = -1;

  function sync() {
    const selected = select.selectedOptions[0]?.label ?? '';
    const next = selected || 'Choose an option';
    const updated = value.textContent !== next || lastOptions !== select.options.length;
    lastOptions = select.options.length;
    value.textContent = next;
    trigger.setAttribute('aria-label', `${name}: ${next}`);
    trigger.disabled = select.disabled;
    if (select.validity.valid) trigger.removeAttribute('aria-invalid');
    if (picker === instance && trigger.disabled) close();
    else if (picker === instance && updated) renderOptions(true);
  }

  select.addEventListener('change', sync);
  select.addEventListener('invalid', event => {
    event.preventDefault();
    trigger.setAttribute('aria-invalid', 'true');
    if (select.form?.querySelector(':invalid') === select) trigger.focus();
  });
  trigger.addEventListener('click', () => open(instance));
  trigger.addEventListener('keydown', event => {
    if (!event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      open(instance);
    }
  });
  label?.addEventListener('click', event => {
    event.preventDefault();
    trigger.focus();
    if (openOnLabel && !trigger.disabled && picker !== instance) open(instance);
  });
  sync();
  return sync;
}
