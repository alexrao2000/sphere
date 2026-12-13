import { getStored } from './ui.js';

const motion = matchMedia('(prefers-reduced-motion: reduce)');

export function loadItemOrder(storageKey, defaults, { changingItems = false } = {}) {
  const saved = getStored(localStorage, storageKey, null);
  if (!Array.isArray(saved) || new Set(saved).size !== saved.length) return defaults;
  const known = saved.filter(key => defaults.includes(key));
  if (changingItems) return [...known, ...defaults.filter(key => !known.includes(key))];
  return known.length === defaults.length && saved.length === defaults.length ? saved : defaults;
}

export function moveItem(items, from, to) {
  if (to < 0 || to >= items.length || from < 0 || from === to) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function arrangeItems(container, orderedElements) {
  orderedElements.forEach((element, index) => {
    const before = container.children[index];
    if (before === element) return;
    if (container.moveBefore) container.moveBefore(element, before ?? null);
    else container.insertBefore(element, before ?? null);
  });
}

export function previewItemOrder(source, items, onDrop) {
  const container = source.parentElement;
  const from = items.indexOf(source);
  if (from < 0) return null;
  const scrollStart = container.scrollTop;
  const slots = items.map(item => {
    const box = item.getBoundingClientRect();
    return { left: box.left, right: box.right, top: box.top + scrollY, bottom: box.bottom + scrollY };
  });
  let current = from;
  let animations = [];

  function slotAt(point) {
    const { clientX: x, clientY } = point;
    const bounds = container.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return from;
    const y = clientY + scrollY + container.scrollTop - scrollStart;
    let nearest = from;
    let distance = 5;
    slots.forEach((slot, index) => {
      const dx = Math.max(slot.left - x, x - slot.right, 0);
      const dy = Math.max(slot.top - y, y - slot.bottom, 0);
      const gap = Math.hypot(dx, dy);
      if (gap < distance) {
        distance = gap;
        nearest = index;
      }
    });
    return nearest;
  }

  function preview(to) {
    if (current === to) return;
    current = to;
    const positions = motion.matches ? [] : items.map(item => [item, item.getBoundingClientRect()]);
    for (const animation of animations) animation.cancel();
    moveItem(items, from, to).forEach((item, index) => {
      item.style.order = index - items.length;
      item.dataset.itemPosition = index + 1;
    });
    source.toggleAttribute('data-item-preview', to !== from);
    animations = positions.flatMap(([item, before]) => {
      const after = item.getBoundingClientRect();
      const x = before.left - after.left;
      const y = before.top - after.top;
      return Math.hypot(x, y) > 1
        ? [item.animate([{ translate: `${x}px ${y}px` }, { translate: '0 0' }], { duration: 150, easing: 'ease-out' })]
        : [];
    });
  }

  return {
    preview(point, overChat) {
      preview(overChat ? from : slotAt(point));
    },
    finish(point, dropped) {
      const to = dropped ? slotAt(point) : from;
      animations.forEach(animation => animation.cancel());
      for (const item of items) {
        item.style.removeProperty('order');
        delete item.dataset.itemPosition;
      }
      source.removeAttribute('data-item-preview');
      if (to !== from) onDrop(moveItem(items, from, to));
    },
  };
}
