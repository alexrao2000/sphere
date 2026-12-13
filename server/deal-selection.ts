const numbers = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const ordering = 'most recent|most valuable|least valuable|most expensive|least expensive|recent|latest|newest|largest|biggest|highest|smallest|lowest|top|bottom';
const quantity = `\\d+|${numbers.join('|')}`;
const ranking = new RegExp(`\\b(?:(?<before>${quantity}) )?(?<order>${ordering})(?: (?<after>${quantity}))? (?<noun>deals?|transactions?|sales?)\\b(?! (?:reps?|representatives?))`);

export function dealSelection(text: string, includeSingular = false) {
  const { before, order, after, noun } = text.match(ranking)?.groups ?? {};
  if (!order || !noun) return null;
  const requested = before ?? after;
  const ascending = /\b(?:bottom|smallest|lowest|least)\b/.test(order);
  const byDate = /\b(?:recent|latest|newest)\b/.test(order);
  const plural = noun.endsWith('s');
  if (!requested && !plural && !byDate && !ascending && !includeSingular) return null;
  const count = requested ? Number(requested) || numbers.indexOf(requested) + 1 : 0;
  const limit = count > 0 ? Math.min(count, 10) : plural ? (byDate ? 3 : 5) : 1;
  return { order: byDate ? 'recent' as const : ascending ? 'smallest' as const : 'largest' as const, limit };
}
