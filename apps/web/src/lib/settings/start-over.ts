/** Start over's typed confirmation (Settings). Pure, so the screen and the action agree. */

/** What the person types to confirm. */
export const START_OVER_PHRASE = 'start over';

/**
 * Whether the typed text confirms. Case and surrounding spaces do not matter: an iPhone keyboard
 * capitalises the first letter ("Start over").
 */
export function isStartOverConfirmation(typed: unknown): boolean {
  return typeof typed === 'string' && typed.trim().toLowerCase() === START_OVER_PHRASE;
}
