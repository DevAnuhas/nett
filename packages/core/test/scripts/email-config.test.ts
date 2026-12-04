/** The hosted auth email push (scripts/auth): built from the very files local Supabase uses. */
import { describe, expect, it } from 'vitest';
import {
  EMAIL_KEYS,
  OTP_KEYS,
  TEMPLATE_KEYS,
  emailKeysToPush,
  SMTP_KEYS,
  configDiff,
  emailConfigPatch,
  lineDiff,
  localEmailConfig,
  parseJsonc,
  smtpConfigPatch,
} from '../../../../scripts/auth/email-config.ts';
import { readLocalEmail } from '../../../../scripts/auth/local-email.ts';

async function realPatch() {
  const { local, patch, templates } = await readLocalEmail();
  return { local, patch, ...templates };
}

function checks(html: string) {
  return {
    code: html.includes('{{ .Token }}'),
    link: html.includes('href="{{ .ConfirmationURL }}"'),
    expiry: html.includes('expires in 15 minutes'),
    styleBlocks: /<style/iu.test(html),
    templateInComments: /<!--[\s\S]*?\{\{[\s\S]*?-->/u.test(html),
  };
}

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
  it('sends exactly the six email keys: a 6-digit code for 15 minutes, subjects and both templates', async () => {
    const { patch, magicLink, confirmation } = await realPatch();
    expect({ keys: Object.keys(patch).toSorted(), patch }).toStrictEqual({
      keys: [...EMAIL_KEYS].toSorted(),
      patch: {
        mailer_otp_length: 6,
        mailer_otp_exp: 900,
        mailer_subjects_magic_link: '{{ .Token }} is your nett sign-in code',
        mailer_subjects_confirmation: '{{ .Token }} is your nett code',
        mailer_templates_magic_link_content: magicLink,
        mailer_templates_confirmation_content: confirmation,
      },
    });
  });

  it('shows the code and the link in both templates, says 15 minutes, and keeps styles inline', async () => {
    const { magicLink, confirmation } = await realPatch();
    const wanted = { code: true, link: true, expiry: true, styleBlocks: false, templateInComments: false };
    expect([checks(magicLink), checks(confirmation)]).toStrictEqual([wanted, wanted]);
  });

  it('refuses a template that does not show the code', async () => {
    const { local } = await realPatch();
    expect(() =>
      emailConfigPatch(local, { magicLink: '<p>{{ .ConfirmationURL }}</p>', confirmation: '{{ .Token }}' }),
    ).toThrow('the magicLink template does not show {{ .Token }}');
  });

  it('says which local setting is missing', () => {
    expect(() => localEmailConfig({ auth: { email: { otp_length: 6 } } })).toThrow('auth.email.otp_expiry');
  });
});

describe('smtpConfigPatch', () => {
  const input = {
    provider: 'resend' as const,
    secret: 're_test_key',
    senderEmail: 'nett@mail.example.com',
    senderName: 'nett',
    emailsPerHour: 30,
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
        smtp_sender_name: 'nett',
        rate_limit_email_sent: 30,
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
