/**
 * Parse a timestamp with an explicit zone. Date.parse alone accepts bare numbers
 * and silently rolls 30 February into March. Check the written day before
 * applying the offset, which can legitimately cross a date boundary.
 */
export function readingTimeMs(value: string): number {
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(value);
  if (!match) return NaN;
  const day = new Date(match[1] + "T00:00:00Z");
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) {
    return NaN;
  }
  return Date.parse(value);
}
