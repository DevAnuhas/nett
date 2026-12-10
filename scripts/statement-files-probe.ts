/**
 * Checks that the web's key opens the PDF function (docs/learned-formats.md §7.1, D-135), before a
 * release relies on it: derives the key from SUPABASE_SECRET_KEY exactly as the web does and posts
 * nothing else to `<NEXT_PUBLIC_SUPABASE_URL>/functions/v1/statement-files`. Prints only the HTTP
 * status and what it means (415 accepted, 401 no match, 503 no keys), or an error code when no
 * answer came: never the key, the derived key or the URL. Run it with the web's env loaded from a
 * mode-600 file outside the repo:
 *
 *   bun --env-file=<that file> scripts/statement-files-probe.ts
 */
import { statementFilesKey, statementFilesUrl } from '../packages/server/src/platform/statement-files-key.ts';
import { failureLine, probeLine } from './lib/statement-files-probe.ts';

async function main(): Promise<number> {
  const secret = process.env.SUPABASE_SECRET_KEY?.trim() ?? '';
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  if (secret === '' || url === '') {
    process.stderr.write('Set SUPABASE_SECRET_KEY and NEXT_PUBLIC_SUPABASE_URL (the web’s env) first.\n');
    return 2;
  }
  // No answer: only an error code, never the error, whose message or stack can name the URL.
  const response = await fetch(statementFilesUrl(url), {
    method: 'POST',
    headers: { authorization: `Bearer ${await statementFilesKey(secret)}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  }).catch((error: unknown) => failureLine(error));
  if (typeof response === 'string') {
    process.stderr.write(`${response}\n`);
    return 1;
  }
  await response.body?.cancel().catch(() => null);
  process.stdout.write(`${probeLine(response.status)}\n`);
  return response.status === 415 ? 0 : 1;
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
process.exitCode = await main();
