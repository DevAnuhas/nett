/** Joins the class names that are set: `cx(styles.button, wide && styles.wide)`. */
export function cx(...names: readonly (string | false | null | undefined)[]): string {
  return names.filter((name): name is string => typeof name === 'string' && name !== '').join(' ');
}
