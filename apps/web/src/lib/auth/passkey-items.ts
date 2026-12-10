/**
 * A passkey as Settings shows it, read by the server with the page (loadPasskeys) and by the browser
 * after the person changes one (usePasskeys). Shared by both, so the two reads show the same thing.
 */
import type { Loaded } from '@/lib/data/load';
import { passkeyName } from './passkey-name.ts';

export interface PasskeyItem {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** The list as the server read it with the page, or why it could not. */
export type PasskeysRead = Loaded<PasskeyItem[]>;

/** Dev fixture mode's passkey (synthetic). */
export const FIXTURE_PASSKEYS: readonly PasskeyItem[] = [
  {
    id: 'fixture-passkey',
    name: 'iPhone',
    createdAt: '2026-08-03T18:05:00+05:30',
    lastUsedAt: '2026-12-01T07:58:00+05:30',
  },
];

/** One of Supabase Auth's passkeys (`GET /passkeys`), as the section shows it. */
export function passkeyItem(passkey: {
  id: string;
  friendly_name?: string;
  created_at: string;
  last_used_at?: string;
}): PasskeyItem {
  return {
    id: passkey.id,
    name: passkeyName(passkey.friendly_name),
    createdAt: passkey.created_at,
    lastUsedAt: passkey.last_used_at ?? null,
  };
}
