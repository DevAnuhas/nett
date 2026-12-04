/**
 * The hosted auth email settings, built from the same files local Supabase uses
 * (`supabase/config.jsonc` and `supabase/templates/*.html`), so the two cannot drift. Pure: the CLIs
 * (`push-email-config.ts`, `cutover.ts`) do the reading, the Management API calls and the printing.
 */
import {
  AUTH_EMAILS,
  AUTH_EMAIL_KEYS,
  LINK_TYPES,
  confirmLinkTemplate,
  perEmail,
} from './email-templates.ts';
import type { AuthEmailKey } from './email-templates.ts';

/** Values the Management API (`/v1/projects/{ref}/config/auth`) accepts for the keys we set. */
export type AuthConfigPatch = Record<string, string | number | boolean>;

export interface LocalEmailConfig {
  otpLength: number;
  otpExpirySeconds: number;
  templates: Record<AuthEmailKey, { subject: string; contentPath: string }>;
}

/** The Management API's subject key for one email (checked against its OpenAPI spec, 4 Dec 2026). */
export function subjectKey(key: AuthEmailKey): string {
  return `mailer_subjects_${key}`;
}

/** The Management API's template body key for one email. */
export function contentKey(key: AuthEmailKey): string {
  return `mailer_templates_${key}_content`;
}

/** Exactly the keys the email push may write (nothing else is ever sent). */
/** The code settings: allowed on every plan and mailer. */
export const OTP_KEYS = ['mailer_otp_length', 'mailer_otp_exp'] as const;
/**
 * Subjects and templates of every auth email (D-101). Supabase refuses to change these on free-tier
 * projects that use the built-in mailer ("Email template modification is not available…"), so they
 * are pushed only with --templates and only once custom SMTP is configured (D-046).
 */
export const TEMPLATE_KEYS: readonly string[] = AUTH_EMAIL_KEYS.flatMap((key) => [
  subjectKey(key),
  contentKey(key),
]);
export const EMAIL_KEYS: readonly string[] = [...OTP_KEYS, ...TEMPLATE_KEYS];

/**
 * The email keys one push may send: the code settings always; the templates only when asked for
 * and custom SMTP is configured (already live, or set in the same push). An error otherwise.
 */
export function emailKeysToPush(opts: {
  templates: boolean;
  smtpConfigured: boolean;
}): { keys: readonly string[] } | { error: string } {
  if (!opts.templates) return { keys: OTP_KEYS };
  if (!opts.smtpConfigured) {
    return {
      error:
        'refusing --templates: custom SMTP is not configured. Supabase does not allow template changes with the built-in mailer on the free tier (D-046); set up SMTP first (docs/email.md).',
    };
  }
  return { keys: EMAIL_KEYS };
}

/** The keys `--smtp` adds. `smtp_pass` is a secret: never printed. */
export const SMTP_KEYS = [
  'smtp_host',
  'smtp_port',
  'smtp_user',
  'smtp_pass',
  'smtp_admin_email',
  'smtp_sender_name',
  'rate_limit_email_sent',
] as const;
export const SECRET_KEYS: ReadonlySet<string> = new Set(['smtp_pass']);

/** Read-only context printed with every dry run: the limits the sign-in screen's words rely on. */
export const CONTEXT_KEYS = [
  'rate_limit_email_sent',
  'smtp_max_frequency',
  'rate_limit_otp',
  'rate_limit_verify',
  'mailer_autoconfirm',
  'smtp_host',
] as const;

/** JSON with comments and trailing commas (config.jsonc): comments go, strings stay intact. */
export function parseJsonc(text: string): unknown {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (ch === '"') {
      const start = i;
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i += 1;
      out += text.slice(start, i);
    } else if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return JSON.parse(out.replaceAll(/,(?<close>\s*[}\]])/gu, '$<close>'));
}

function at(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
}

function textAt(value: unknown, path: readonly string[]): string {
  const found = at(value, path);
  if (typeof found !== 'string' || found === '') {
    throw new Error(`config.jsonc: ${path.join('.')} must be text`);
  }
  return found;
}

function integerAt(value: unknown, path: readonly string[]): number {
  const found = at(value, path);
  if (typeof found !== 'number' || !Number.isSafeInteger(found) || found <= 0) {
    throw new Error(`config.jsonc: ${path.join('.')} must be a positive whole number`);
  }
  return found;
}

/** The auth email settings in `supabase/config.jsonc` (auth.email): the code and every template. */
export function localEmailConfig(config: unknown): LocalEmailConfig {
  const email = ['auth', 'email'];
  const template = (key: AuthEmailKey) => ({
    subject: textAt(config, [...email, 'template', key, 'subject']),
    contentPath: textAt(config, [...email, 'template', key, 'content_path']),
  });
  return {
    otpLength: integerAt(config, [...email, 'otp_length']),
    otpExpirySeconds: integerAt(config, [...email, 'otp_expiry']),
    templates: perEmail(template),
  };
}

/**
 * What every template must hold before it goes anywhere: the code, and (when the email has a link)
 * Nett's own /auth/confirm link with the right type, never Supabase's /verify (which spends the
 * token on any GET, so a mail scanner could use it up: D-102). The subject must be the one
 * email-templates.ts words, so config.jsonc and the generator cannot drift.
 */
export function templateProblems(key: AuthEmailKey, subject: string, body: string): string[] {
  const problems: string[] = [];
  if (!body.includes('{{ .Token }}')) problems.push(`the ${key} template does not show {{ .Token }}`);
  const type = LINK_TYPES[key];
  if (type !== null && !body.includes(`href="${confirmLinkTemplate(type)}"`)) {
    problems.push(`the ${key} template does not link to /auth/confirm with type ${type}`);
  }
  if (body.includes('.ConfirmationURL')) problems.push(`the ${key} template links to Supabase's /verify`);
  if (subject !== AUTH_EMAILS[key].subject) {
    problems.push(`config.jsonc's ${key} subject differs from scripts/auth/email-templates.ts`);
  }
  return problems;
}

/** The code settings and every subject and template, from the local config and the templates' contents. */
export function emailConfigPatch(
  local: LocalEmailConfig,
  contents: Record<AuthEmailKey, string>,
): AuthConfigPatch {
  const problems = AUTH_EMAIL_KEYS.flatMap((key) =>
    templateProblems(key, local.templates[key].subject, contents[key]),
  );
  if (problems.length > 0) throw new Error(problems.join('; '));
  const patch: AuthConfigPatch = {
    mailer_otp_length: local.otpLength,
    mailer_otp_exp: local.otpExpirySeconds,
  };
  for (const key of AUTH_EMAIL_KEYS) {
    patch[subjectKey(key)] = local.templates[key].subject;
    patch[contentKey(key)] = contents[key];
  }
  return patch;
}

/**
 * Resend's free plan, read 4 Dec 2026 (resend.com/docs/knowledge-base/account-quotas-and-limits):
 * 100 emails a UTC calendar day (00:00 to 24:00 UTC) and 3,000 a month, sent and received
 * together. Past either, Resend answers 429 and sends nothing: the sign-in email simply fails.
 */
export const RESEND_FREE_CAPS = { perUtcDay: 100, perMonth: 3000 } as const;

export interface EmailLimitAssumptions {
  /** GoTrue restarts a day we allow for: each one starts a fresh window (any auth config change restarts it). */
  restartsPerDay: number;
  /** Emails one counted send can put out: 1, except a secure email change, which writes to both addresses. */
  emailsPerSend: number;
}

/**
 * The most emails `rate_limit_email_sent` (N an hour) can let out (D-105). GoTrue v2.199.0 counts it
 * in memory in fixed one-hour windows that start when the process starts, not on UTC hours
 * (`internal/ratelimit/interval.go`), so a UTC day can touch 25 windows and a 31-day month
 * 31 × 24 + 1 = 745, plus one per restart. It counts one per send, and only while email
 * confirmations are on (`mailer_autoconfirm` false; with autoconfirm GoTrue skips the limit
 * altogether, `internal/api/mail.go`).
 */
export function worstCaseEmails(
  perHour: number,
  { restartsPerDay, emailsPerSend }: EmailLimitAssumptions,
): { perUtcDay: number; perMonth: number } {
  const dayWindows = 25 + restartsPerDay;
  const monthWindows = 31 * 24 + 1 + 31 * restartsPerDay;
  return {
    perUtcDay: dayWindows * perHour * emailsPerSend,
    perMonth: monthWindows * perHour * emailsPerSend,
  };
}

/** The largest hourly limit whose worst case stays within both caps (0 when none does). */
export function largestSafeHourlyLimit(
  caps: { perUtcDay: number; perMonth: number },
  assumptions: EmailLimitAssumptions,
): number {
  const one = worstCaseEmails(1, assumptions);
  return Math.min(Math.floor(caps.perUtcDay / one.perUtcDay), Math.floor(caps.perMonth / one.perMonth));
}

/**
 * The hourly email limit the cutover sets (D-105): 3. Sign-in emails, one restart a day: 78 a UTC
 * day at most, 2,328 a month. Secure email changes send two emails per counted send; the 22 left
 * each day absorb that many, and Nett offers no email change of its own.
 */
export const EMAILS_PER_HOUR = largestSafeHourlyLimit(RESEND_FREE_CAPS, {
  restartsPerDay: 1,
  emailsPerSend: 1,
});

/** The SMTP senders docs/email.md describes. Each fixes its own host, port and user. */
export type SmtpProvider = 'resend' | 'zoho' | 'gmail';

/** Zoho Mail's SMTP host per data centre: use the one your Zoho account lives in. */
export const ZOHO_SMTP_HOSTS = [
  'smtp.zoho.com',
  'smtp.zoho.eu',
  'smtp.zoho.in',
  'smtp.zoho.com.au',
  'smtp.zoho.jp',
] as const;

export interface SmtpInput {
  provider: SmtpProvider;
  /** Resend: the API key (re_…). Zoho or Gmail: the mailbox's app password, never its real password. */
  secret: string;
  senderEmail: string;
  senderName: string;
  emailsPerHour: number;
  /** Zoho only: the data centre's SMTP host (default smtp.zoho.com). */
  host?: string;
}

function smtpServer(input: SmtpInput): { host: string; user: string; pass: string } {
  switch (input.provider) {
    case 'resend': {
      if (!input.secret.startsWith('re_')) {
        throw new Error('RESEND_API_KEY does not look like a Resend key (re_…)');
      }
      return { host: 'smtp.resend.com', user: 'resend', pass: input.secret };
    }
    case 'zoho': {
      const host = input.host ?? 'smtp.zoho.com';
      if (!(ZOHO_SMTP_HOSTS as readonly string[]).includes(host)) {
        throw new Error(`NETT_SMTP_HOST must be one of ${ZOHO_SMTP_HOSTS.join(', ')}`);
      }
      if (input.secret.trim().length < 12) {
        throw new Error('NETT_SMTP_APP_PASSWORD must be a Zoho app password');
      }
      return { host, user: input.senderEmail, pass: input.secret.trim() };
    }
    case 'gmail': {
      const pass = input.secret.replaceAll(' ', '');
      if (!/^[a-z]{16}$/iu.test(pass)) {
        throw new Error('NETT_SMTP_APP_PASSWORD must be a 16-letter Google app password');
      }
      return { host: 'smtp.gmail.com', user: input.senderEmail, pass };
    }
    default: {
      throw new Error('unknown SMTP provider');
    }
  }
}

/**
 * Custom SMTP (docs/email.md): Resend, Zoho Mail or Gmail over TLS from the first byte on 465
 * (Resend: `smtp.resend.com`, user `resend`, the API key as password; 465 and 2465 are implicit
 * TLS, 587 STARTTLS). Prepared, not switched on.
 */
export function smtpConfigPatch(input: SmtpInput): AuthConfigPatch {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(input.senderEmail)) {
    throw new Error('NETT_SMTP_SENDER must be the email address mail is sent from');
  }
  if (!Number.isSafeInteger(input.emailsPerHour) || input.emailsPerHour < 1) {
    throw new Error('NETT_SMTP_EMAILS_PER_HOUR must be a positive whole number');
  }
  const server = smtpServer(input);
  return {
    smtp_host: server.host,
    smtp_port: '465',
    smtp_user: server.user,
    smtp_pass: server.pass,
    smtp_admin_email: input.senderEmail,
    smtp_sender_name: input.senderName,
    rate_limit_email_sent: input.emailsPerHour,
  };
}

/** lcs[i][j]: length of the longest common run of a[i..] and b[j..]. */
function lcsTable(a: readonly string[], b: readonly string[]): number[][] {
  const table = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    const row = table[i] ?? [];
    const below = table[i + 1] ?? [];
    for (let j = b.length - 1; j >= 0; j -= 1) {
      row[j] = a[i] === b[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  return table;
}

/** Line diff (longest common subsequence): '- ' removed, '+ ' added; unchanged lines left out. */
export function lineDiff(before: string, after: string): string[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const lcs = lcsTable(a, b);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const left = a[i];
    const right = b[j];
    if (left !== undefined && right !== undefined && left === right) {
      i += 1;
      j += 1;
      continue;
    }
    const keepLeft = (lcs[i + 1]?.[j] ?? 0) > (lcs[i]?.[j + 1] ?? 0);
    if (right !== undefined && (left === undefined || !keepLeft)) {
      out.push(`+ ${right}`);
      j += 1;
    } else {
      out.push(`- ${left ?? ''}`);
      i += 1;
    }
  }
  return out;
}

function shown(value: unknown): string {
  return value === undefined || value === null ? '(not set)' : JSON.stringify(value);
}

/** What the patch would change on the hosted project, one block per key. Secrets never print. */
export function configDiff(
  current: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, string | number | boolean | null>>,
): string[] {
  const out: string[] = [];
  for (const [key, next] of Object.entries(patch)) {
    const now = current[key];
    if (now === next || (typeof next === 'number' && now === String(next))) {
      out.push(`  ${key}: unchanged`);
    } else if (SECRET_KEYS.has(key)) {
      out.push(`~ ${key}: (secret) ${now === undefined || now === null || now === '' ? 'set' : 'replaced'}`);
    } else if (typeof next === 'string' && next.includes('\n')) {
      out.push(
        `~ ${key}:`,
        ...lineDiff(typeof now === 'string' ? now : '', next).map((line) => `    ${line}`),
      );
    } else {
      out.push(`~ ${key}: ${shown(now)} -> ${shown(next)}`);
    }
  }
  return out;
}
