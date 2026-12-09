/**
 * The token a confirmation link carries, as the page hands it on. The website never checks it and
 * never learns whether it is good: it only puts it in the button's form, and the `news` function
 * decides. So the page looks the same for every token, a missing one included, and a link scanner
 * that opens it learns nothing and confirms nothing.
 */

/** Longer than any token the function issues. Anything past it is dropped, not embedded in the page. */
const MAX_TOKEN_LENGTH = 512;

/** The `t` of a confirmation link, or '' when it is missing, repeated, or too long to be one. */
export function tokenFromQuery(value: string | string[] | undefined): string {
  return typeof value === 'string' && value.length <= MAX_TOKEN_LENGTH ? value : '';
}
