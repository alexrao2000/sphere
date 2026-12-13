import { byId, getStored, putStored } from './ui.js';
import { chartNoteStorageKey } from '../shared/chart-note-context.js';

function surfaceFrame(element, { left, top, width, height } = element.getBoundingClientRect()) {
  const { backgroundColor, backdropFilter, borderColor, borderRadius, boxShadow } = getComputedStyle(element);
  return {
    left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
    margin: '0px', right: 'auto', bottom: 'auto', overflow: 'clip',
    backgroundColor, backdropFilter, borderColor, borderRadius, boxShadow,
  };
}

export function createChartNotes({ onChange, getAnchor, onOutsideDismiss }) {
  const notes = new Map(Object.entries(getStored(localStorage, chartNoteStorageKey, {}) ?? {}));
  const action = byId('chart-note-action');
  const display = byId('chart-note');
  const dialog = byId('chart-note-dialog');
  const input = byId('chart-note-input');
  const point = byId('chart-note-point');
  const date = byId('chart-note-date');
  const count = byId('chart-note-count');
  const remove = dialog.querySelector('[value=remove]');
  const save = dialog.querySelector('[value=save]');
  const form = dialog.querySelector('form');
  const openingIcon = dialog.querySelector('.chart-note-opening-icon');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let selected;
  let editing;
  let origin;
  let anchorOffset;
  let backdropPress;
  let animations = [];
  let closing = false;

  function stopMotion() {
    for (const animation of animations) animation.cancel();
    animations = [];
  }

  function setEditorPosition(left, top) {
    const x = `${left}px`;
    const y = `${top}px`;
    if (x === dialog.style.getPropertyValue('--note-left') && y === dialog.style.getPropertyValue('--note-top')) return;
    stopMotion();
    dialog.style.setProperty('--note-left', x);
    dialog.style.setProperty('--note-top', y);
  }

  function placeEditor() {
    const anchor = getAnchor() ?? action.getBoundingClientRect();
    const view = window.visualViewport;
    const margin = 12;
    const minWidth = 172;
    const offsetLeft = view?.offsetLeft ?? 0;
    const offsetTop = view?.offsetTop ?? 0;
    const leftEdge = offsetLeft + margin;
    const topEdge = offsetTop + margin;
    const rightEdge = offsetLeft + (view?.width ?? innerWidth) - margin;
    const bottomEdge = offsetTop + (view?.height ?? innerHeight) - margin;
    dialog.style.maxWidth = `${Math.max(1, rightEdge - leftEdge)}px`;
    dialog.style.maxHeight = `${Math.max(1, bottomEdge - topEdge)}px`;
    const preferredWidth = dialog.getBoundingClientRect().width;
    const rightRoom = rightEdge - anchor.right;
    const leftRoom = anchor.left - leftEdge;
    const openRight = rightRoom >= preferredWidth || (leftRoom < preferredWidth && rightRoom >= leftRoom);
    const sideRoom = openRight ? rightRoom : leftRoom;
    if (sideRoom >= Math.min(minWidth, preferredWidth)) {
      dialog.style.maxWidth = `${Math.min(preferredWidth, sideRoom)}px`;
    }
    const { width, height } = dialog.getBoundingClientRect();
    const x = openRight ? anchor.right : anchor.left - width;
    const above = anchor.top - height;
    const y = above < topEdge && anchor.bottom + height <= bottomEdge ? anchor.bottom : above;
    const left = Math.max(leftEdge, Math.min(x, rightEdge - width));
    const top = Math.max(topEdge, Math.min(y, bottomEdge - height));
    anchorOffset = { x: left - anchor.left, y: top - anchor.top };
    setEditorPosition(left, top);
    dialog.dataset.anchored = '';
  }

  function followAnchor() {
    if (!dialog.open || closing || !anchorOffset) return;
    const anchor = getAnchor();
    if (anchor) setEditorPosition(anchor.left + anchorOffset.x, anchor.top + anchorOffset.y);
  }

  function updatePlacement() {
    if (!dialog.open || closing) return;
    stopMotion();
    placeEditor();
  }

  window.addEventListener('resize', updatePlacement);
  window.addEventListener('scroll', followAnchor, { capture: true, passive: true });
  window.visualViewport?.addEventListener('resize', updatePlacement);
  window.visualViewport?.addEventListener('scroll', followAnchor);

  function expandFrom(source) {
    const duration = 280;
    const { width, height } = source;
    animations = [
      dialog.animate([source, surfaceFrame(dialog)], {
        id: 'chart-note-expand', duration, easing: 'cubic-bezier(.22,.72,.22,1)',
      }),
      openingIcon.animate([{ width, height, opacity: 1 }, { width, height, opacity: 0 }], { duration: 105 }),
      form.animate([{ opacity: 0 }, { opacity: 0, offset: .35 }, { opacity: 1 }], { duration }),
    ];
  }

  function dismiss(outside = false) {
    if (closing) return;
    closing = true;
    const finish = () => {
      dialog.close('cancel');
      if (outside) onOutsideDismiss();
    };
    const { left, top, width, height } = action.getBoundingClientRect();
    if (reduceMotion.matches || !width || !height) {
      finish();
      return;
    }
    const panel = dialog.getBoundingClientRect();
    const start = surfaceFrame(dialog, panel);
    const { opacity } = getComputedStyle(form);
    stopMotion();
    form.inert = true;
    const fade = form.animate([{ opacity }, { opacity: 0 }], { duration: 110, fill: 'forwards' });
    if (outside) {
      const x = Math.max(0, Math.min(panel.width, left + width / 2 - panel.left));
      const y = Math.max(0, Math.min(panel.height, top + height / 2 - panel.top));
      const frame = { ...start, transformOrigin: `${x}px ${y}px` };
      const exit = dialog.animate([
        { ...frame, transform: 'scale(1)', opacity: 1 },
        { ...frame, transform: 'scale(0)', opacity: 0 },
      ], { id: 'chart-note-dismiss', duration: 185, easing: 'cubic-bezier(.35,0,.48,1)', fill: 'forwards' });
      animations = [exit, fade];
      exit.onfinish = finish;
      return;
    }

    const destination = { ...origin, left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` };
    const duration = 230;
    const collapse = dialog.animate([start, destination], {
      id: 'chart-note-collapse', duration, easing: 'cubic-bezier(.45,0,.45,1)', fill: 'forwards',
    });
    const iconSize = { width: destination.width, height: destination.height };
    animations = [
      collapse,
      fade,
      openingIcon.animate([
        { ...iconSize, opacity: 0 }, { ...iconSize, opacity: 0, offset: .65 }, { ...iconSize, opacity: 1 },
      ], { duration, fill: 'forwards' }),
    ];
    collapse.onfinish = finish;
  }

  function updateCount() {
    count.textContent = `${input.value.length} / ${input.maxLength}`;
    save.disabled = !input.value.trim();
  }

  action.addEventListener('click', () => {
    if (!selected || dialog.open || closing) return;
    stopMotion();
    origin = surfaceFrame(action);
    editing = selected.key;
    point.textContent = selected.label;
    date.textContent = selected.date;
    date.hidden = !selected.date;
    input.value = notes.get(editing) ?? '';
    remove.hidden = !input.value;
    dialog.returnValue = '';
    updateCount();
    dialog.showModal();
    placeEditor();
    if (!reduceMotion.matches && parseFloat(origin.width) > 0) expandFrom(origin);
  });

  input.addEventListener('input', () => {
    updateCount();
  });
  function onBackdrop(event) {
    if (event.target !== dialog) return false;
    const { left, top, right, bottom } = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
  }
  dialog.addEventListener('pointerdown', event => {
    backdropPress = event.isPrimary && event.button === 0 && onBackdrop(event) ? [event.clientX, event.clientY] : undefined;
  });
  dialog.addEventListener('click', event => {
    if (backdropPress && onBackdrop(event) &&
        Math.hypot(event.clientX - backdropPress[0], event.clientY - backdropPress[1]) < 7) dismiss(true);
    backdropPress = undefined;
  });
  dialog.addEventListener('pointercancel', () => { backdropPress = undefined; });

  dialog.addEventListener('submit', event => {
    if (closing || event.submitter?.value === 'cancel') {
      event.preventDefault();
      dismiss();
      return;
    }
    if (event.submitter?.value === 'save' && !input.value.trim()) {
      event.preventDefault();
    }
  });

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  });

  dialog.addEventListener('close', () => {
    stopMotion();
    closing = false;
    form.inert = false;
    anchorOffset = undefined;
    backdropPress = undefined;
    delete dialog.dataset.anchored;
    if (dialog.returnValue === 'save') notes.set(editing, input.value.trim());
    else if (dialog.returnValue === 'remove') notes.delete(editing);
    else return;
    putStored(localStorage, chartNoteStorageKey, Object.fromEntries(notes));
    onChange();
  });

  return {
    followAnchor,
    get: key => notes.get(key),
    select(point) {
      selected = point;
      const label = point && notes.has(point.key) ? 'Edit note' : 'Add note';
      action.setAttribute('aria-label', label);
      action.dataset.tooltip = `${label} (Alt+Enter)`;
    },
    show(key) {
      const note = notes.get(key);
      display.hidden = !note;
      display.textContent = note ?? '';
    },
  };
}
