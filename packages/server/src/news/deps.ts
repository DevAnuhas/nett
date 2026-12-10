/** What the `news` function's use-cases and the news jobs are given by their adapter. */
import type { Sql } from '../db.ts';
import type { NewsLinks } from './emails.ts';
import type { ResendPort } from './resend.ts';

export interface NewsDeps {
  sql: Sql;
  resend: ResendPort;
  /** NEWS_TOKEN_SECRET: unsubscribe links and IP keys. */
  tokenSecret: string;
  /** NEWS_DAILY_CAP: sends a UTC day (confirmations, welcomes and tips together). */
  dailyCap: number;
  links: NewsLinks;
  /** The clock (tests inject it). Default: now. */
  now?: () => Date;
  /** What failed, for the function's log: never an address, a token or a body. */
  onError?: (what: string, error: unknown) => void;
}

export function clockOf(deps: Pick<NewsDeps, 'now'>): Date {
  return deps.now?.() ?? new Date();
}
