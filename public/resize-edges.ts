export const resizeEdges = {
  n: 'top', ne: 'top right', e: 'right', se: 'bottom right',
  s: 'bottom', sw: 'bottom left', w: 'left', nw: 'top left',
};

export type ResizeEdge = keyof typeof resizeEdges;
type Bounds = { left: number; top: number; width: number; height: number };
type Limits = { minWidth: number; minHeight: number; left: number; right: number; top: number; bottom: number };

export function resizeBounds(bounds: Bounds, edge: ResizeEdge, dx: number, dy: number, limits: Limits) {
  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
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

type ResizeOptions = {
  className: string;
  label?: string;
  signal?: AbortSignal;
  onStart(edge: ResizeEdge): boolean | void;
  onMove(edge: ResizeEdge, dx: number, dy: number): void;
  onEnd(): void;
  onReset(): void;
};

export function addResizeHandles(panel: HTMLElement, {
  className, label = 'Resize panel', signal, onStart, onMove, onEnd, onReset,
}: ResizeOptions) {
  const handles = (Object.keys(resizeEdges) as ResizeEdge[]).map(edge => {
    const handle: HTMLElement = document.createElement(edge === 'nw' ? 'button' : 'span');
    handle.className = className;
    handle.dataset.resizeEdge = edge;
    if (handle instanceof HTMLButtonElement) {
      handle.type = 'button';
      handle.setAttribute('aria-label', label);
      handle.title = 'Drag, use arrow keys to resize, or press Enter to reset';
    } else {
      handle.setAttribute('aria-hidden', 'true');
    }

    let pointer: { id: number; x: number; y: number } | undefined;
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
      const arrows: Partial<Record<string, [number, number]>> = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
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
