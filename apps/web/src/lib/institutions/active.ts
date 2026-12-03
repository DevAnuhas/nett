/**
 * Which row the picker's arrow keys land on. Focus stays in the search field (Home, End and
 * letters keep editing the text); the active row is announced through aria-activedescendant. Pure.
 */
const PAGE = 8;

const STEP: Readonly<Record<string, number>> = {
  ArrowDown: 1,
  ArrowUp: -1,
  PageDown: PAGE,
  PageUp: -PAGE,
};

/** The new active row, or null when the key is not a row move (or there are no rows). */
export function moveActive(current: number, key: string, count: number): number | null {
  const step = Object.hasOwn(STEP, key) ? STEP[key] : undefined;
  if (step === undefined || count === 0) return null;
  return Math.min(Math.max(current + step, 0), count - 1);
}
