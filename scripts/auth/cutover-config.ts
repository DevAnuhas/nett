/**
 * The domain cutover's auth settings (D-106), built in one place so one reviewed command changes
 * them together: Resend SMTP, every template, the email limit, the site URL, the redirect allow-list
 * and the passkey origins. Pure: scripts/auth/cutover.ts reads, prints and writes.
 *
 * It never changes the passkey RP ID (D-104): it refuses to run unless the project's RP ID is
 * already nett-ledger.vercel.app, and it never sends `webauthn_rp_id`. Lists already on the
 * project (allow-list entries, origins) are kept: entries are only added, never dropped, so the
 * owner's own `nett://auth/callback` survives.
 */
import { CANONICAL_ORIGIN, PASSKEY_RP_ID, PRODUCTION_ORIGINS } from '../../apps/web/src/lib/domains.ts';
import { EMAILS_PER_HOUR, EMAIL_KEYS, SMTP_KEYS, smtpConfigPatch } from './email-config.ts';
import type { AuthConfigPatch } from './email-config.ts';

/** Keys the cutover sets besides the email and SMTP keys. */
export const CUTOVER_KEYS = [
  'site_url',
  'uri_allow_list',
  'webauthn_rp_origins',
  'mailer_autoconfirm',
  'mailer_secure_email_change_enabled',
  'smtp_max_frequency',
] as const;

/** Every key one cutover may write; anything else in a patch is refused. */
export const ALLOWED_CUTOVER_KEYS: ReadonlySet<string> = new Set([
  ...EMAIL_KEYS,
  ...SMTP_KEYS,
  ...CUTOVER_KEYS,
]);

/**
 * Keys a rollback restores from the saved before-values. Subjects and templates stay: they link to
 * /auth/confirm on the Site URL, which works on either domain, and the built-in mailer refuses
 * template changes on the free tier anyway (D-046).
 */
export const ROLLBACK_KEYS: readonly string[] = [
  ...CUTOVER_KEYS,
  ...SMTP_KEYS.filter((key) => key !== 'smtp_pass'),
];

/** Seconds before the same address may get another email (Supabase's default; kept explicit). */
export const SAME_ADDRESS_SECONDS = 60;

/**
 * Where auth may redirect, for both production origins: the email-link landing (it takes ?next=)
 * and the PKCE callback. GoTrue matches entries as globs against the whole URL, query included, so
 * each ends in `**` (checked in GoTrue v2.199.0, `utilities.IsRedirectURLValid`).
 */
export function redirectEntries(origins: readonly string[] = PRODUCTION_ORIGINS): string[] {
  return origins.flatMap((origin) => [`${origin}/auth/continue**`, `${origin}/auth/callback**`]);
}

/** A comma-separated Management API list as entries (blank and surrounding spaces dropped). */
export function listEntries(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

/** `current` with every `wanted` entry it lacks added at the end, in order; nothing removed. */
export function mergedList(current: unknown, wanted: readonly string[]): string {
  const entries = listEntries(current);
  for (const entry of wanted) if (!entries.includes(entry)) entries.push(entry);
  return entries.join(',');
}

export interface SenderInput {
  /** RESEND_API_KEY; absent in a dry run before the key exists (then it is reported, never invented). */
  resendKey: string | null;
  /** NETT_SMTP_SENDER: an address on the verified Resend domain (nettledger.com or a subdomain). */
  senderEmail: string;
  senderName: string;
}

export type CutoverPlan =
  | { ok: true; patch: AuthConfigPatch; missingSecret: boolean }
  | { ok: false; error: string };

function senderProblem(senderEmail: string): string | null {
  const domain = senderEmail.split('@')[1]?.toLowerCase() ?? '';
  const canonical = new URL(CANONICAL_ORIGIN).hostname;
  return domain === canonical || domain.endsWith(`.${canonical}`)
    ? null
    : `NETT_SMTP_SENDER must be an address on ${canonical} (the domain Resend verifies), not ${senderEmail}`;
}

/**
 * The whole cutover patch from the local email patch (otp settings, subjects, templates), the
 * sender, and the project's current config (for the RP ID check and the lists it extends).
 */
export function cutoverPlan(
  emailPatch: AuthConfigPatch,
  sender: SenderInput,
  current: Readonly<Record<string, unknown>>,
): CutoverPlan {
  if (current.webauthn_rp_id !== PASSKEY_RP_ID) {
    return {
      ok: false,
      error: `refusing: the project's passkey RP ID is ${JSON.stringify(current.webauthn_rp_id ?? null)}, not ${PASSKEY_RP_ID}. The cutover never moves the RP ID (D-104); find out why it differs first.`,
    };
  }
  const problem = senderProblem(sender.senderEmail);
  if (problem !== null) return { ok: false, error: problem };
  const smtp = smtpConfigPatch({
    provider: 'resend',
    // A dry run without the key still shows every other change; the key itself is never printed.
    secret: sender.resendKey ?? 're_dry_run_placeholder',
    senderEmail: sender.senderEmail,
    senderName: sender.senderName,
    emailsPerHour: EMAILS_PER_HOUR,
  });
  const patch: AuthConfigPatch = {
    ...emailPatch,
    ...smtp,
    smtp_max_frequency: SAME_ADDRESS_SECONDS,
    // GoTrue applies the email limit only while confirmations are on (D-105).
    mailer_autoconfirm: false,
    // The email-change template says both addresses must confirm: make it true.
    mailer_secure_email_change_enabled: true,
    site_url: CANONICAL_ORIGIN,
    uri_allow_list: mergedList(current.uri_allow_list, redirectEntries()),
    webauthn_rp_origins: mergedList(current.webauthn_rp_origins, PRODUCTION_ORIGINS),
  };
  const stray = Object.keys(patch).filter((key) => !ALLOWED_CUTOVER_KEYS.has(key));
  if (stray.length > 0) return { ok: false, error: `refusing to send unexpected keys: ${stray.join(', ')}` };
  return { ok: true, patch, missingSecret: sender.resendKey === null };
}

/** The saved before-values a rollback sends back (null where the project had none). */
export function rollbackPatch(
  before: Readonly<Record<string, unknown>>,
  only: readonly string[] | null,
): { ok: true; patch: Record<string, string | number | boolean | null> } | { ok: false; error: string } {
  const keys = only ?? ROLLBACK_KEYS;
  const unknown = keys.filter((key) => !ROLLBACK_KEYS.includes(key));
  if (unknown.length > 0) return { ok: false, error: `cannot roll back: ${unknown.join(', ')}` };
  const patch: Record<string, string | number | boolean | null> = {};
  for (const key of keys) {
    const value = before[key];
    patch[key] =
      typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : null;
  }
  return { ok: true, patch };
}

/** Keys whose value on the project differs from what was sent (secrets are never compared). */
export function unapplied(sent: AuthConfigPatch, after: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(sent)
    .filter(([key]) => key !== 'smtp_pass')
    .filter(
      ([key, value]) => after[key] !== value && !(typeof value === 'number' && after[key] === String(value)),
    )
    .map(([key]) => key);
}
