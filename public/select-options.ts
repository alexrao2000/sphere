type VerticalBounds = { top: number; bottom: number };

const gap = 6;
const edge = 8;

function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function matchingOptions<Option extends { label: string }>(options: readonly Option[], query: string) {
  const terms = searchText(query).split(' ').filter(Boolean);
  return options.filter(option => terms.every(term => searchText(option.label).includes(term)));
}

export function dropdownPlacement(anchor: VerticalBounds & { left: number; width: number }, viewport: VerticalBounds, desiredHeight: number) {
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
