export const dayMs = 86_400_000;
export const weekMs = 7 * dayMs;

export function isoDay(value: number | Date): string {
  return (typeof value === 'number' ? new Date(value) : value).toISOString().slice(0, 10);
}

export function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && isoDay(time) === value;
}

export function utcWeekStart(value: number | Date): number {
  const date = typeof value === 'number' ? new Date(value) : value;
  return Date.parse(isoDay(date)) - ((date.getUTCDay() + 6) % 7) * dayMs;
}
