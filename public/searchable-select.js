import { icon } from './ui.js';

const menuId = 'sphere-select-menu';
const listId = 'sphere-select-options';
const gap = 6;
const edge = 8;

function searchText(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function matchingOptions(options, query) {
  const terms = searchText(query).split(' ').filter(Boolean);
  return options.filter(option => terms.every(term => searchText(option.label).includes(term)));
}

export function dropdownPlacement(anchor, viewport, desiredHeight) {
  const below = viewport.bottom - edge - anchor.bottom - gap;
  const above = anchor.top - gap - viewport.top - edge;
  const opensUp = below < desiredHeight && above > below;
  return {
    left: anchor.left,
    width: anchor.width,
    top: opensUp ? anchor.top - gap : anchor.bottom + gap,
    maxHeight: Math.max(0, Math.min(desiredHeight, opensUp ? above : below)),
    opensUp,
  };
}

let menu;
let search;
let list;
let empty;
let picker;
let choices = [];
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

function highlight(index, reveal = false) {
  activeIndex = index;
  for (const [i, element] of [...list.children].entries()) element.toggleAttribute('data-active', i === index);
  const option = list.children[index];
  if (!option) {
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
  const previous = keepActive ? choices[activeIndex]?.index : undefined;
  choices = matchingOptions([...picker.select.options].map(option => ({
    index: option.index,
    label: option.label,
    disabled: option.disabled || Boolean(option.closest('optgroup')?.disabled),
  })), search.value);

  list.replaceChildren(...choices.map((choice, i) => {
    const option = document.createElement('div');
    option.id = `sphere-select-option-${i}`;
    option.className = 'select-option';
    option.dataset.optionIndex = String(i);
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(choice.index === picker.select.selectedIndex));
    if (choice.disabled) option.setAttribute('aria-disabled', 'true');
    const label = document.createElement('span');
    label.textContent = choice.label;
    const check = document.createElement('span');
    check.className = 'select-check';
    check.innerHTML = icon('check');
    option.append(label, check);
    return option;
  }));
  empty.hidden = choices.length > 0;
  if (!keepActive) list.scrollTop = 0;
  const selected = choices.findIndex(item => !item.disabled && item.index === (previous ?? picker.select.selectedIndex));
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

function choose(index) {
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

function open(next) {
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
  search = menu.querySelector('input');
  list = menu.querySelector('.select-options');
  empty = menu.querySelector('.select-empty');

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
    const option = event.target.closest('[data-option-index]:not([aria-disabled])');
    if (event.pointerType === 'mouse' && option) highlight(Number(option.dataset.optionIndex));
  });
  list.addEventListener('click', event => {
    const option = event.target.closest('[data-option-index]');
    if (option) choose(Number(option.dataset.optionIndex));
  });
  function dismissOutside(event) {
    if (picker && !menu.contains(event.target) && !picker.trigger.contains(event.target)) close();
  }
  document.addEventListener('pointerdown', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside);
  window.addEventListener('scroll', event => {
    if (picker && !menu.contains(event.target)) position();
  }, { capture: true, passive: true });
  window.addEventListener('resize', position);
  window.visualViewport?.addEventListener('resize', position);
  window.visualViewport?.addEventListener('scroll', position);
}

export function createSearchableSelect(select, { openOnLabel = false } = {}) {
  attachMenu();
  const label = select.labels[0];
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
  select.parentElement.append(trigger);
  const instance = { select, trigger, name };
  const value = trigger.firstElementChild;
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
