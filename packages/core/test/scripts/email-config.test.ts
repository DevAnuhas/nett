/** The hosted auth email push (scripts/auth): built from the very files local Supabase uses. */
import { describe, expect, it } from 'vitest';
import {
  EMAILS_PER_HOUR,
  EMAIL_KEYS,
  OTP_KEYS,
  RESEND_FREE_CAPS,
  TEMPLATE_KEYS,
  emailKeysToPush,
  SMTP_KEYS,
  configDiff,
  contentKey,
  emailConfigPatch,
  largestSafeHourlyLimit,
  lineDiff,
  localEmailConfig,
  parseJsonc,
  smtpConfigPatch,
  subjectKey,
  templateProblems,
  worstCaseEmails,
} from '../../../../scripts/auth/email-config.ts';
import { AUTH_EMAILS, AUTH_EMAIL_KEYS } from '../../../../scripts/auth/email-templates.ts';
import { readLocalEmail } from '../../../../scripts/auth/local-email.ts';

describe('parseJsonc', () => {
  it('drops comments and trailing commas, never touching strings', () => {
    expect(
      parseJsonc(`{
        // a line comment
        "url": "http://localhost:3000", /* block */
        "quote": "say \\"hi\\" // not a comment",
        "list": [1, 2,],
      }`),
    ).toStrictEqual({ url: 'http://localhost:3000', quote: 'say "hi" // not a comment', list: [1, 2] });
  });
});

describe('emailConfigPatch', () => {
  it('sends the 6-digit code for 15 minutes and every email’s subject and template, from the real files', async () => {
    const { patch, templates } = await readLocalEmail();
    const expected: Record<string, string | number> = { mailer_otp_length: 6, mailer_otp_exp: 900 };
    for (const key of AUTH_EMAIL_KEYS) {
      expected[subjectKey(key)] = AUTH_EMAILS[key].subject;
      expected[contentKey(key)] = templates[key];
    }
    expect({ keys: Object.keys(patch).toSorted(), patch }).toStrictEqual({
      keys: [...EMAIL_KEYS].toSorted(),
      patch: expected,
    });
  });

  it('names the Management API keys exactly (its OpenAPI spec, 4 Dec 2026)', () => {
    expect([subjectKey('email_change'), contentKey('reauthentication')]).toStrictEqual([
      'mailer_subjects_email_change',
      'mailer_templates_reauthentication_content',
    ]);
  });

  it('refuses a template without the code, with Supabase’s /verify link, or a subject that drifted', async () => {
    const { local, templates } = await readLocalEmail();
    expect(() =>
      emailConfigPatch(local, { ...templates, magic_link: '<a href="{{ .ConfirmationURL }}">x</a>' }),
    ).toThrow(
      /magic_link template does not show \{\{ \.Token \}\}.*does not link to \/auth\/confirm.*\/verify/u,
    );
    expect(templateProblems('confirmation', 'Your code', templates.confirmation)).toStrictEqual([
      "config.jsonc's confirmation subject differs from scripts/auth/email-templates.ts",
    ]);
    expect(
      templateProblems('reauthentication', AUTH_EMAILS.reauthentication.subject, '{{ .Token }}'),
    ).toStrictEqual([]);
  });

  it('says which local setting is missing', () => {
    expect(() => localEmailConfig({ auth: { email: { otp_length: 6 } } })).toThrow('auth.email.otp_expiry');
  });
});

describe('the hourly email limit (D-105)', () => {
  const signIns = { restartsPerDay: 1, emailsPerSend: 1 };

  it('is 3: at most 78 a UTC day and 2,328 a month, under Resend’s free 100 and 3,000', () => {
    expect(EMAILS_PER_HOUR).toBe(3);
    expect(worstCaseEmails(EMAILS_PER_HOUR, signIns)).toStrictEqual({ perUtcDay: 78, perMonth: 2328 });
    expect(RESEND_FREE_CAPS).toStrictEqual({ perUtcDay: 100, perMonth: 3000 });
  });

  it('counts the 25 hour windows a UTC day touches, 745 a month, and one more per restart', () => {
    expect(worstCaseEmails(1, { restartsPerDay: 0, emailsPerSend: 1 })).toStrictEqual({
      perUtcDay: 25,
      perMonth: 745,
    });
  });

  it('would not fit 4 an hour once GoTrue restarts, nor any limit with two emails a send at 3', () => {
    expect(worstCaseEmails(4, signIns).perUtcDay).toBeGreaterThan(RESEND_FREE_CAPS.perUtcDay);
    expect(largestSafeHourlyLimit(RESEND_FREE_CAPS, { restartsPerDay: 0, emailsPerSend: 1 })).toBe(4);
    expect(largestSafeHourlyLimit(RESEND_FREE_CAPS, { restartsPerDay: 1, emailsPerSend: 2 })).toBe(1);
  });
});

describe('smtpConfigPatch', () => {
  const input = {
    provider: 'resend' as const,
    secret: 're_test_key',
    senderEmail: 'nett@mail.example.com',
    senderName: 'Nett',
    emailsPerHour: 3,
  };

  it('prepares Resend over implicit TLS with a higher hourly limit', () => {
    const patch = smtpConfigPatch(input);
    expect({ keys: Object.keys(patch).toSorted(), patch }).toStrictEqual({
      keys: [...SMTP_KEYS].toSorted(),
      patch: {
        smtp_host: 'smtp.resend.com',
        smtp_port: '465',
        smtp_user: 'resend',
        smtp_pass: 're_test_key',
        smtp_admin_email: 'nett@mail.example.com',
        smtp_sender_name: 'Nett',
        rate_limit_email_sent: 3,
      },
    });
  });

  it.each([
    [{ secret: 'sk_live' }, 'RESEND_API_KEY'],
    [{ senderEmail: 'nett' }, 'NETT_SMTP_SENDER'],
    [{ emailsPerHour: 0 }, 'NETT_SMTP_EMAILS_PER_HOUR'],
  ])('refuses %j', (bad, message) => {
    expect(() => smtpConfigPatch({ ...input, ...bad })).toThrow(message);
  });
});

describe('configDiff', () => {
  it('prints unchanged keys, scalar changes, template line changes, and never a secret', () => {
    const current = {
      mailer_otp_length: 8,
      mailer_otp_exp: 900,
      mailer_templates_magic_link_content: '<p>\nold\n</p>',
      smtp_pass: 'old-secret',
    };
    expect(
      configDiff(current, {
        mailer_otp_length: 6,
        mailer_otp_exp: 900,
        mailer_templates_magic_link_content: '<p>\nnew\n</p>',
        smtp_pass: 're_new_secret',
      }),
    ).toStrictEqual([
      '~ mailer_otp_length: 8 -> 6',
      '  mailer_otp_exp: unchanged',
      '~ mailer_templates_magic_link_content:',
      '    + new',
      '    - old',
      '~ smtp_pass: (secret) replaced',
    ]);
  });

  it('diffs lines by their longest common run', () => {
    expect(lineDiff('a\nb\nc', 'a\nc\nd')).toStrictEqual(['- b', '+ d']);
  });
});

describe('emailKeysToPush (D-046: templates need custom SMTP)', () => {
  it('sends only the code settings by default', () => {
    expect(emailKeysToPush({ templates: false, smtpConfigured: false })).toStrictEqual({ keys: OTP_KEYS });
    expect(emailKeysToPush({ templates: false, smtpConfigured: true })).toStrictEqual({ keys: OTP_KEYS });
  });

  it('refuses templates while custom SMTP is not configured, and says why', () => {
    const result = emailKeysToPush({ templates: true, smtpConfigured: false });
    expect(Object.keys(result)).toStrictEqual(['error']);
    expect(JSON.stringify(result)).toMatch(/built-in mailer/u);
  });

  it('sends templates and subjects once custom SMTP is configured', () => {
    expect(emailKeysToPush({ templates: true, smtpConfigured: true })).toStrictEqual({ keys: EMAIL_KEYS });
  });

  it('splits the email keys into code settings and templates with nothing left over', () => {
    expect([...OTP_KEYS, ...TEMPLATE_KEYS].toSorted()).toStrictEqual([...EMAIL_KEYS].toSorted());
  });
});

describe('smtpConfigPatch presets (Zoho Mail, Gmail)', () => {
  const base = { senderEmail: 'nett@example.com', senderName: 'nett', emailsPerHour: 30 };

  it('zoho uses its data-centre host, the mailbox as user and the app password', () => {
    expect(
      smtpConfigPatch({ ...base, provider: 'zoho', secret: 'abcd1234efgh', host: 'smtp.zoho.in' }),
    ).toMatchObject({ smtp_host: 'smtp.zoho.in', smtp_port: '465', smtp_user: 'nett@example.com' });
    expect(smtpConfigPatch({ ...base, provider: 'zoho', secret: 'abcd1234efgh' })).toMatchObject({
      smtp_host: 'smtp.zoho.com',
    });
  });

  it('zoho refuses an unknown host or a too-short secret', () => {
    expect(() =>
      smtpConfigPatch({ ...base, provider: 'zoho', secret: 'abcd1234efgh', host: 'smtp.evil.test' }),
    ).toThrow(/NETT_SMTP_HOST/u);
    expect(() => smtpConfigPatch({ ...base, provider: 'zoho', secret: 'short' })).toThrow(/app password/u);
  });

  it('gmail uses smtp.gmail.com and a 16-letter app password, spaces dropped', () => {
    expect(
      smtpConfigPatch({
        ...base,
        provider: 'gmail',
        secret: 'abcd efgh ijkl mnop',
        senderEmail: 'someone@gmail.com',
      }),
    ).toMatchObject({
      smtp_host: 'smtp.gmail.com',
      smtp_user: 'someone@gmail.com',
      smtp_pass: 'abcdefghijklmnop',
    });
    expect(() => smtpConfigPatch({ ...base, provider: 'gmail', secret: 'not-an-app-password' })).toThrow(
      /16-letter/u,
    );
  });
});
