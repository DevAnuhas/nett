/**
 * The hosted auth email settings, built from the same files local Supabase uses
 * (`supabase/config.jsonc` and `supabase/templates/*.html`), so the two cannot drift. Pure: the CLI
 * (`push-email-config.ts`) does the reading, the Management API calls and the printing.
 */

/** Values the Management API (`/v1/projects/{ref}/config/auth`) accepts for the keys we set. */
export type AuthConfigPatch = Record<string, string | number>;

export interface LocalEmailConfig {
  otpLength: number;
  otpExpirySeconds: number;
  magicLink: { subject: string; contentPath: string };
  confirmation: { subject: string; contentPath: string };
}

/** Exactly the keys the email push may write (nothing else is ever sent). */
/** The code settings: allowed on every plan and mailer. */
export const OTP_KEYS = ['mailer_otp_length', 'mailer_otp_exp'] as const;
/**
 * Subjects and templates. Supabase refuses to change these on free-tier projects that use the
 * built-in mailer ("Email template modification is not available…"), so they are pushed only with
 * --templates and only once custom SMTP is configured (D-046).
 */
export const TEMPLATE_KEYS = [
  'mailer_subjects_magic_link',
  'mailer_subjects_confirmation',
  'mailer_templates_magic_link_content',
  'mailer_templates_confirmation_content',
] as const;
export const EMAIL_KEYS = [...OTP_KEYS, ...TEMPLATE_KEYS] as const;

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

/** The sign-in email settings in `supabase/config.jsonc` (auth.email). */
export function localEmailConfig(config: unknown): LocalEmailConfig {
  const email = ['auth', 'email'];
  return {
    otpLength: integerAt(config, [...email, 'otp_length']),
    otpExpirySeconds: integerAt(config, [...email, 'otp_expiry']),
    magicLink: {
      subject: textAt(config, [...email, 'template', 'magic_link', 'subject']),
      contentPath: textAt(config, [...email, 'template', 'magic_link', 'content_path']),
    },
    confirmation: {
      subject: textAt(config, [...email, 'template', 'confirmation', 'subject']),
      contentPath: textAt(config, [...email, 'template', 'confirmation', 'content_path']),
    },
  };
}

/** The six email keys, from the local config and the template files' contents. */
export function emailConfigPatch(
  local: LocalEmailConfig,
  templates: { magicLink: string; confirmation: string },
): AuthConfigPatch {
  for (const [name, body] of Object.entries(templates)) {
    if (!body.includes('{{ .Token }}')) throw new Error(`the ${name} template does not show {{ .Token }}`);
  }
  return {
    mailer_otp_length: local.otpLength,
    mailer_otp_exp: local.otpExpirySeconds,
    mailer_subjects_magic_link: local.magicLink.subject,
    mailer_subjects_confirmation: local.confirmation.subject,
    mailer_templates_magic_link_content: templates.magicLink,
    mailer_templates_confirmation_content: templates.confirmation,
  };
}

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

/** Custom SMTP (docs/email.md): Resend, Zoho Mail or Gmail over TLS on 465. Prepared, not switched on. */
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
export function configDiff(current: Record<string, unknown>, patch: AuthConfigPatch): string[] {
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
