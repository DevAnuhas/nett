/**
 * Every auth email (D-101): generated from one module, committed as the files Supabase reads, each
 * showing the code and (but for reauthentication) Nett's own /auth/confirm link with the type
 * `verifyOtp` needs, in the app's Deep forest palette at readable contrast.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node and read the committed files
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../../../../apps/web/src/lib/theme/contrast.ts';
import {
  APP_MARKER,
  APP_REDIRECT,
  AUTH_EMAILS,
  AUTH_EMAIL_KEYS,
  EMAIL_PALETTE,
  LINK_TYPES,
  confirmLinkTemplate,
  renderAuthEmail,
} from '../../../../scripts/auth/email-templates.ts';
import type { AuthEmailKey } from '../../../../scripts/auth/email-templates.ts';

const ROOT = new URL('../../../../', import.meta.url);

async function committed(key: AuthEmailKey): Promise<string> {
  return readFile(new URL(`supabase/templates/${AUTH_EMAILS[key].file}`, ROOT), 'utf8');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&#34;');
}

/**
 * What GoTrue's html/template does with these actions, for text and attribute values alike: the one
 * conditional the templates use (`{{ if eq .Name `literal` }}…{{ end }}`), then each value, escaped.
 * The real engine was run on the committed files too (Go 1.27 html/template, 4 Dec): same links.
 */
function fill(html: string, vars: Record<string, string>): string {
  const decided = html.replaceAll(
    /\{\{ if eq \.(?<name>[A-Za-z]+) `(?<literal>[^`]*)` \}\}(?<body>.*?)\{\{ end \}\}/gu,
    (_whole, name: string, literal: string, body: string) => (vars[name] === literal ? body : ''),
  );
  return decided.replaceAll(/\{\{ \.(?<name>[A-Za-z]+) \}\}/gu, (_whole, name: string) => {
    const value = vars[name];
    if (value === undefined) throw new Error(`no value for .${name}`);
    return escapeHtml(value);
  });
}

/** The cells of an email that lack their own background, as an attribute or as a style. */
function cellsWithoutBackground(html: string): string[] {
  return [...html.matchAll(/<td(?<attrs>[^>]*)>/gu)]
    .map((m) => m.groups?.attrs ?? '')
    .filter((attrs) => !/bgcolor="#[0-9a-f]{6}"/u.test(attrs) || !/background-color: #/u.test(attrs));
}

/** Emails with a link, and the type each one asks verifyOtp for. */
const LINKED = AUTH_EMAIL_KEYS.flatMap((key) => {
  const type = LINK_TYPES[key];
  return type === null ? [] : [[key, type] as const];
});

/** The href of the email's one link, as a mail client hands it to the browser. */
function linkIn(html: string): string | null {
  const href = /<a href="(?<href>[^"]*)"/u.exec(html)?.groups?.href;
  return href === undefined ? null : href.replaceAll('&amp;', '&');
}

/** The visible text of an email: tags, the comment and the head dropped. */
function visibleText(html: string): string {
  return html
    .replace(/<head>[\s\S]*?<\/head>/u, '')
    .replaceAll(/<!--[\s\S]*?-->/gu, '')
    .replaceAll(/<[^>]+>/gu, ' ')
    .replaceAll(/\s+/gu, ' ')
    .trim();
}

const VARS = {
  SiteURL: 'https://nettledger.com',
  Token: '000000',
  TokenHash: 'a1'.repeat(28),
  Email: 'old@example.com',
  NewEmail: 'new@example.com',
  /** What the website asks for: its own landing, so the link stays in the browser. */
  RedirectTo: 'https://nettledger.com/auth/continue?next=%2F',
};

/** The same email, asked for by the iPhone app. */
const FROM_APP = { ...VARS, RedirectTo: APP_REDIRECT };

describe('the committed templates', () => {
  it.each(AUTH_EMAIL_KEYS)('%s is exactly what scripts/auth/email-templates.ts renders', async (key) => {
    // Run `bun scripts/auth/write-email-templates.ts` when this fails.
    await expect(committed(key)).resolves.toBe(renderAuthEmail(key));
  });
});

describe('each email', () => {
  it.each(LINKED)('%s shows the code and one link: /auth/confirm with type %s', (key, type) => {
    const html = fill(renderAuthEmail(key), VARS);
    expect({
      code: visibleText(html).includes('000000'),
      link: linkIn(html),
      links: html.match(/<a /gu)?.length,
    }).toStrictEqual({
      code: true,
      link: `https://nettledger.com/auth/confirm?token_hash=${VARS.TokenHash}&type=${type}`,
      links: 1,
    });
  });

  it('reauthentication shows only the code: its token is never verified by a link', () => {
    const html = fill(renderAuthEmail('reauthentication'), VARS);
    expect({ code: visibleText(html).includes('000000'), link: linkIn(html) }).toStrictEqual({
      code: true,
      link: null,
    });
  });

  it('asks verifyOtp for the type each token needs (GoTrue verifyTokenHash)', () => {
    expect(LINK_TYPES).toStrictEqual({
      magic_link: 'email',
      confirmation: 'email',
      recovery: 'recovery',
      invite: 'invite',
      email_change: 'email_change',
      reauthentication: null,
    });
  });

  it('follows the Site URL, so the same file is right before and after the domain moves', () => {
    const before = fill(renderAuthEmail('magic_link'), {
      ...VARS,
      SiteURL: 'https://nett-ledger.vercel.app',
    });
    expect(linkIn(before)).toBe(
      `https://nett-ledger.vercel.app/auth/confirm?token_hash=${VARS.TokenHash}&type=email`,
    );
    expect(confirmLinkTemplate('email')).toBe(
      '{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=email{{ if eq .RedirectTo `nett://auth/callback` }}&amp;via=app{{ end }}',
    );
  });

  it.each(LINKED)('%s marks a link the iPhone app asked for with via=app, and no other', (key, type) => {
    const base = `https://nettledger.com/auth/confirm?token_hash=${VARS.TokenHash}&type=${type}`;
    expect({
      fromApp: linkIn(fill(renderAuthEmail(key), FROM_APP)),
      fromWebsite: linkIn(fill(renderAuthEmail(key), VARS)),
      fromSiteUrl: linkIn(fill(renderAuthEmail(key), { ...VARS, RedirectTo: VARS.SiteURL })),
    }).toStrictEqual({ fromApp: `${base}&via=app`, fromWebsite: base, fromSiteUrl: base });
  });

  it('marks only an exact match: the app passes exactly nett://auth/callback', () => {
    const near = { ...VARS, RedirectTo: `${APP_REDIRECT}?x=1` };
    expect([
      APP_REDIRECT,
      APP_MARKER,
      linkIn(fill(renderAuthEmail('magic_link'), near))?.endsWith('via=app'),
    ]).toStrictEqual(['nett://auth/callback', 'via=app', false]);
  });

  it.each(AUTH_EMAIL_KEYS)(
    '%s loads nothing from anywhere, names no domain, keeps styles inline, and writes "Nett"',
    (key) => {
      const html = renderAuthEmail(key);
      expect({
        urls: html.match(/https?:\/\//gu),
        images: /<img|src=|url\(/iu.test(html),
        styleBlocks: /<style/iu.test(html),
        templateInComments: /<!--[\s\S]*?\{\{[\s\S]*?-->/u.test(html),
        verifyLink: html.includes('.ConfirmationURL'),
        name: visibleText(html).startsWith('Nett '),
        lowercaseName: /\bnett\b/u.test(visibleText(html)),
      }).toStrictEqual({
        urls: null,
        images: false,
        styleBlocks: false,
        templateInComments: false,
        verifyLink: false,
        name: true,
        lowercaseName: false,
      });
    },
  );

  it('escapes the addresses it shows (html/template does; the fill above stands in for it)', () => {
    const html = fill(renderAuthEmail('email_change'), { ...VARS, NewEmail: '"><b>x</b>@example.com' });
    expect(html).not.toContain('<b>x</b>');
    expect(visibleText(html)).toContain('old@example.com');
  });

  it.each(AUTH_EMAIL_KEYS)('%s puts its own background on every cell, as an attribute and a style', (key) => {
    expect(cellsWithoutBackground(renderAuthEmail(key))).toStrictEqual([]);
  });
});

describe('the palette', () => {
  it('is the app’s Deep forest, as tokens.css has it', async () => {
    const css = await readFile(new URL('apps/web/src/styles/tokens.css', ROOT), 'utf8');
    const start = css.indexOf("[data-theme='dark'] {");
    const dark = css.slice(start, css.indexOf('}', start));
    const token = (name: string) => new RegExp(`--nett-${name}:\\s*(#[0-9a-f]{6})`, 'u').exec(dark)?.[1];
    expect(EMAIL_PALETTE).toStrictEqual({
      canvas: token('canvas'),
      surface: token('surface'),
      sunken: token('sunken'),
      line: token('line'),
      text: token('text'),
      text2: token('text-2'),
      mint: token('mint'),
      onMint: token('on-mint'),
    });
  });

  it('keeps every text pair the emails use at WCAG AA, and dark text on the mint button', () => {
    const p = EMAIL_PALETTE;
    const pairs = [
      ['text', p.text, p.surface],
      ['text-2', p.text2, p.surface],
      ['code', p.text, p.sunken],
      ['button', p.onMint, p.mint],
    ] as const;
    const failing = pairs.filter(([, fg, bg]) => contrastRatio(fg, bg) < 4.5).map(([name]) => name);
    expect(failing).toStrictEqual([]);
    expect(contrastRatio(p.onMint, '#ffffff')).toBeGreaterThan(contrastRatio(p.mint, '#ffffff'));
  });
});
