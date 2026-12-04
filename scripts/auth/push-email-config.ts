/**
 * Pushes the sign-in email settings to the hosted Supabase project through the Management API
 * (`PATCH /v1/projects/{ref}/config/auth`), from the files local Supabase uses
 * (`supabase/config.jsonc`, `supabase/templates/*.html`). Only with --apply.
 *
 * By default only the code settings are sent (the 6-digit length and the 15-minute expiry): they
 * are allowed with the built-in mailer. The subjects and templates need --templates, and the
 * script refuses that until custom SMTP is configured, because Supabase rejects template changes
 * on free-tier projects that use the built-in mailer (D-046).
 *
 *   SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts          # dry run
 *   SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts --apply
 *
 * --smtp also prepares custom SMTP through Resend (docs/email.md: not switched on yet). It needs
 * RESEND_API_KEY and NETT_SMTP_SENDER (an address on your verified sending domain); optional
 * NETT_SMTP_SENDER_NAME (default "Nett") and NETT_SMTP_EMAILS_PER_HOUR (default EMAILS_PER_HOUR, sized
 * under Resend's free caps: D-105). Dry run unless --apply. Every dry run also prints the current
 * limits the sign-in screen relies on.
 *
 * At the domain cutover use scripts/auth/cutover.ts instead: it sets all of this and the site URL,
 * redirect URLs and passkey origins in one reviewed change (D-106).
 */
import {
  CONTEXT_KEYS,
  EMAILS_PER_HOUR,
  SMTP_KEYS,
  configDiff,
  emailKeysToPush,
  smtpConfigPatch,
} from './email-config.ts';
import type { AuthConfigPatch, SmtpProvider } from './email-config.ts';
import { readLocalEmail } from './local-email.ts';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`set ${name}`);
  return value;
}

function smtpProvider(): SmtpProvider {
  const value = process.env.NETT_SMTP_PROVIDER ?? 'resend';
  if (value === 'resend' || value === 'zoho' || value === 'gmail') return value;
  throw new Error('NETT_SMTP_PROVIDER must be resend, zoho or gmail');
}

function smtpPatch(): AuthConfigPatch {
  const provider = smtpProvider();
  return smtpConfigPatch({
    provider,
    secret: provider === 'resend' ? env('RESEND_API_KEY') : env('NETT_SMTP_APP_PASSWORD'),
    senderEmail: env('NETT_SMTP_SENDER'),
    senderName: process.env.NETT_SMTP_SENDER_NAME ?? 'Nett',
    emailsPerHour: Number(process.env.NETT_SMTP_EMAILS_PER_HOUR ?? String(EMAILS_PER_HOUR)),
    host: process.env.NETT_SMTP_HOST,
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
  const templates = args.includes('--templates');
  const local = await readLocalEmail();
  const current = await managementApi('GET');
  const choice = emailKeysToPush({
    templates,
    smtpConfigured: smtp || (typeof current.smtp_host === 'string' && current.smtp_host !== ''),
  });
  if ('error' in choice) throw new Error(choice.error);
  const emailPatch = Object.fromEntries(Object.entries(local.patch).filter(([k]) => choice.keys.includes(k)));
  const patch: AuthConfigPatch = { ...emailPatch, ...(smtp ? smtpPatch() : {}) };
  const allowed = new Set<string>([...choice.keys, ...(smtp ? SMTP_KEYS : [])]);
  const stray = Object.keys(patch).filter((k) => !allowed.has(k));
  if (stray.length > 0) throw new Error(`refusing to send unexpected keys: ${stray.join(', ')}`);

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
