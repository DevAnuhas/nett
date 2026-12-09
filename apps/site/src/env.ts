/**
 * The only module in the website that reads process.env. Every function takes its source, so tests
 * pass their own and nothing here needs stubbing.
 *
 * It reads one thing, and no secret: the website has no sign-in, no database and no key
 * (docs/domains.md §2). Its news form posts straight to the `news` Edge Function, which holds them.
 */
import 'server-only';

type Source = Readonly<Record<string, string | undefined>>;

// oxlint-disable-next-line node/no-process-env -- this is the one module that reads it
const PROCESS_ENV: Source = process.env;

/** True only under `next dev`. Blog drafts render there and nowhere else. */
export function isDevelopment(source: Source = PROCESS_ENV): boolean {
  return source.NODE_ENV === 'development';
}
