export const resizeEdges = {
  n: 'top', ne: 'top right', e: 'right', se: 'bottom right',
  s: 'bottom', sw: 'bottom left', w: 'left', nw: 'top left',
};

export function resizeBounds(bounds, edge, dx, dy, limits) {
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  let { left, top, width, height } = bounds;
  if (edge.includes('w')) {
    const right = left + width;
    width = clamp(width - dx, limits.minWidth, right - limits.left);
    left = right - width;
  } else if (edge.includes('e')) {
    width = clamp(width + dx, limits.minWidth, limits.right - left);
  }
  if (edge.includes('n')) {
    const bottom = top + height;
    height = clamp(height - dy, limits.minHeight, bottom - limits.top);
    top = bottom - height;
  } else if (edge.includes('s')) {
    height = clamp(height + dy, limits.minHeight, limits.bottom - top);
  }
  return { left, top, width, height };
}

export function addResizeHandles(panel, { className, label = 'Resize panel', signal, onStart, onMove, onEnd, onReset }) {
  const handles = Object.entries(resizeEdges).map(([edge, name]) => {
    const handle = document.createElement(edge === 'nw' ? 'button' : 'span');
    handle.className = className;
    handle.dataset.resizeEdge = edge;
    if (edge === 'nw') {
      handle.type = 'button';
      handle.setAttribute('aria-label', label);
      handle.title = 'Drag, use arrow keys to resize, or press Enter to reset';
    } else {
      handle.setAttribute('aria-hidden', 'true');
    }

    let pointer;
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointer !== undefined || onStart(edge) === false) return;
      event.preventDefault();
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      handle.setPointerCapture(pointer.id);
    }, { signal });
    handle.addEventListener('pointermove', event => {
      if (pointer?.id !== event.pointerId) return;
      onMove(edge, event.clientX - pointer.x, event.clientY - pointer.y);
    }, { signal });
    handle.addEventListener('lostpointercapture', event => {
      if (pointer?.id !== event.pointerId) return;
      pointer = undefined;
      onEnd();
    }, { signal });
    if (edge === 'nw') {
      const arrows = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
      handle.addEventListener('keydown', event => {
        const delta = arrows[event.key];
        if (!delta || onStart(edge) === false) return;
        event.preventDefault();
        onMove(edge, ...delta);
        onEnd();
      }, { signal });
      handle.addEventListener('click', event => {
        if (event.detail === 0) onReset();
      }, { signal });
    }
    panel.append(handle);
    return handle;
  });
  return () => handles.forEach(handle => handle.remove());
}
