/**
 * `aria-describedby` from the ids of what describes a control (its hint, its error), leaving out
 * what is not on screen. Undefined when nothing is, so no attribute points at nothing.
 */
export function describedBy(...ids: readonly (string | false | null | undefined)[]): string | undefined {
  const present = ids.filter((id): id is string => typeof id === 'string' && id !== '');
  return present.length === 0 ? undefined : present.join(' ');
}
