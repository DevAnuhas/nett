/**
 * The typed confirmation in a ConfirmSheet ("Type start over to confirm"). One rule for the sheet
 * and the server: it lives with the server's use-cases (packages/server/src/typed-confirmation.ts),
 * which refuse by it too.
 */
export { matchesTypedPhrase } from '@nett/server/typed-confirmation.ts';
