/**
 * When a new agent token stops working, and what Settings says about each token. The choices and
 * words are the iPhone app's (owner, 4 Dec: "web gets the same choice", default Never); the server
 * stores and enforces the expiry (access.createAgentToken). Pure.
 */
import type { AgentTokenView } from '@nett/server/contracts.ts';
import { formatShortDate, todayInZone } from '@/lib/format/dates';

export type TokenExpiry = 'never' | '30' | '90' | '365';

export interface TokenExpiryOption {
  value: TokenExpiry;
  label: string;
  /** Days until it stops working; null never. */
  days: number | null;
}

export const TOKEN_EXPIRY_OPTIONS: readonly TokenExpiryOption[] = [
  { value: 'never', label: 'Never', days: null },
  { value: '30', label: 'After 30 days', days: 30 },
  { value: '90', label: 'After 90 days', days: 90 },
  { value: '365', label: 'After a year', days: 365 },
];

export const DEFAULT_TOKEN_EXPIRY: TokenExpiry = 'never';

/** A choice's days for `createAgentToken`'s `expiresInDays`; null for Never. */
export function expiryDays(choice: TokenExpiry): number | null {
  return TOKEN_EXPIRY_OPTIONS.find((o) => o.value === choice)?.days ?? null;
}

/** A value the chooser offers, or null for anything else. */
export function parseTokenExpiry(value: string): TokenExpiry | null {
  return TOKEN_EXPIRY_OPTIONS.find((o) => o.value === value)?.value ?? null;
}

function localDay(instant: string, today: string, timeZone: string): string {
  return formatShortDate(todayInZone(new Date(instant), timeZone), today);
}

/** 'Last used 1 Dec' / 'Not used yet', on the owner's calendar. */
export function lastUsedLine(lastUsedAt: string | null, today: string, timeZone: string): string {
  return lastUsedAt === null ? 'Not used yet' : `Last used ${localDay(lastUsedAt, today, timeZone)}`;
}

interface Clock {
  now: Date;
  today: string;
  timeZone: string;
}

/**
 * 'Last used 1 Dec. Token nett_pat_Zt8m… Expires 3 Jan 2027.' A token stops at its expiry instant
 * (the server refuses it from then on), so it reads 'Expired.' from that moment.
 */
export function tokenLine(
  token: Pick<AgentTokenView, 'lastUsedAt' | 'tokenPrefix' | 'expiresAt'>,
  { now, today, timeZone }: Clock,
): string {
  const parts = [`${lastUsedLine(token.lastUsedAt, today, timeZone)}.`, `Token ${token.tokenPrefix}…`];
  if (token.expiresAt !== null) {
    parts.push(
      Date.parse(token.expiresAt) <= now.getTime()
        ? 'Expired.'
        : `Expires ${localDay(token.expiresAt, today, timeZone)}.`,
    );
  }
  return parts.join(' ');
}
