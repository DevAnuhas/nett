/**
 * Pushes the sign-in email settings to the hosted Supabase project through the Management API
 * (`PATCH /v1/projects/{ref}/config/auth`), from the files local Supabase uses: the 6-digit code
 * length and its 15-minute expiry, the subjects and both templates (`supabase/config.jsonc`,
 * `supabase/templates/*.html`). Only those six keys are sent, and only with --apply.
 *
 *   SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts          # dry run
 *   SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts --apply
 *
 * --smtp also prepares custom SMTP through Resend (docs/email.md: not switched on yet). It needs
 * RESEND_API_KEY and NETT_SMTP_SENDER (an address on your verified sending domain); optional
 * NETT_SMTP_SENDER_NAME (default "nett") and NETT_SMTP_EMAILS_PER_HOUR (default 30). Dry run unless
 * --apply. Every dry run also prints the current limits the sign-in screen relies on.
 */
import { CONTEXT_KEYS, EMAIL_KEYS, SMTP_KEYS, configDiff, smtpConfigPatch } from './email-config.ts';
import type { AuthConfigPatch } from './email-config.ts';
import { readLocalEmail } from './local-email.ts';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`set ${name}`);
  return value;
}

function smtpPatch(): AuthConfigPatch {
  return smtpConfigPatch({
    apiKey: env('RESEND_API_KEY'),
    senderEmail: env('NETT_SMTP_SENDER'),
    senderName: process.env.NETT_SMTP_SENDER_NAME ?? 'nett',
    emailsPerHour: Number(process.env.NETT_SMTP_EMAILS_PER_HOUR ?? '30'),
  });
}

async function managementApi(
  method: 'GET' | 'PATCH',
  body?: AuthConfigPatch,
): Promise<Record<string, unknown>> {
  const url = `https://api.supabase.com/v1/projects/${encodeURIComponent(env('SUPABASE_PROJECT_REF'))}/config/auth`;
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${env('SUPABASE_ACCESS_TOKEN')}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} config/auth: ${res.status} ${await res.text()}`);
  const json: unknown = await res.json();
  if (typeof json !== 'object' || json === null) throw new Error(`${method} config/auth: not an object`);
  return Object.fromEntries(Object.entries(json));
}

async function main(args: readonly string[]): Promise<void> {
  const apply = args.includes('--apply');
  const smtp = args.includes('--smtp');
  const local = await readLocalEmail();
  const patch: AuthConfigPatch = { ...local.patch, ...(smtp ? smtpPatch() : {}) };
  const allowed = new Set<string>([...EMAIL_KEYS, ...(smtp ? SMTP_KEYS : [])]);
  const stray = Object.keys(patch).filter((k) => !allowed.has(k));
  if (stray.length > 0) throw new Error(`refusing to send unexpected keys: ${stray.join(', ')}`);

  const current = await managementApi('GET');
  const lines = [
    'Current limits (read only):',
    ...CONTEXT_KEYS.map((k) => `  ${k}: ${JSON.stringify(current[k] ?? null)}`),
    '',
    `${apply ? 'Applying' : 'Dry run (add --apply to write)'}:`,
    ...configDiff(current, patch),
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
  if (!apply) return;
  await managementApi('PATCH', patch);
  process.stdout.write(`Done: ${Object.keys(patch).length} keys written.\n`);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main(process.argv.slice(2));
}
