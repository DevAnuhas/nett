/**
 * A passkey's name, as Settings shows and renames it (the iPhone app's rename, parity rule 4 Dec).
 * GoTrue keeps up to 120 characters of `friendly_name`. Pure.
 */

export const MAX_PASSKEY_NAME = 120;

/** The app's words for a name GoTrue would not keep. */
export const PASSKEY_NAME_PROBLEM = `Give the passkey a name of up to ${MAX_PASSKEY_NAME} characters.`;

/** What a passkey is called: its trimmed name, or 'Passkey' when it has none. */
export function passkeyName(friendlyName: string | null | undefined): string {
  const name = friendlyName?.trim() ?? '';
  return name === '' ? 'Passkey' : name;
}

/**
 * The name to save (trimmed), or null when it is empty or longer than GoTrue keeps. Counted as the
 * name field counts it (UTF-16 units, its maxLength), so what the field takes is what saves.
 */
export function renamedPasskey(name: string): string | null {
  const trimmed = name.trim();
  return trimmed === '' || trimmed.length > MAX_PASSKEY_NAME ? null : trimmed;
}

/** Said in the Passkeys section when a rename finds the passkey gone (removed on another device). */
export const PASSKEY_GONE = 'That passkey was removed elsewhere, so there is nothing to rename.';

/**
 * Why GoTrue refused a rename, from its HTTP status: 404, the passkey is no longer on the account;
 * 400, GoTrue would not keep the name; anything else, a failure to try again.
 */
export function renameRefusal(status: number | undefined): 'gone' | 'name' | 'failed' {
  if (status === 404) return 'gone';
  if (status === 400) return 'name';
  return 'failed';
}
