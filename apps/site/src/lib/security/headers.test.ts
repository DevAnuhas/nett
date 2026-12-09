import { describe, expect, it } from 'vitest';
import { NEWS_FUNCTION_ORIGIN } from '@/lib/news/contract';
import {
  DATA_CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  contentSecurityPolicy,
  createNonce,
  cspDirectives,
} from './headers';

const NONCE = 'dGVzdC1ub25jZS0wMDAwMDAwMA==';

/** The directives that decide where a page may load anything from. */
const LOADING = new Set(['default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src']);

function directive(policy: string, name: string): string | undefined {
  return policy
    .split('; ')
    .find((part) => part === name || part.startsWith(`${name} `))
    ?.slice(name.length)
    .trim();
}

function header(name: string): string | undefined {
  return SECURITY_HEADERS.find((entry) => entry.key.toLowerCase() === name.toLowerCase())?.value;
}

describe('contentSecurityPolicy', () => {
  const production = contentSecurityPolicy({ nonce: NONCE, development: false });
  const development = contentSecurityPolicy({ nonce: NONCE, development: true });

  it('runs only the website’s own scripts, and inline ones that carry this request’s nonce', () => {
    expect(directive(production, 'script-src')).toBe(`'self' 'nonce-${NONCE}'`);
  });

  it('never trusts what a script loads: no strict-dynamic, so no third-party script can ride in', () => {
    expect(production).not.toContain("'strict-dynamic'");
  });

  it('never allows inline or evaluated scripts in production', () => {
    expect(production).not.toContain("'unsafe-inline'");
    expect(production).not.toContain("'unsafe-eval'");
  });

  it('allows styles from the site and this request’s nonce only: no inline style attributes', () => {
    expect(directive(production, 'style-src')).toBe(`'self' 'nonce-${NONCE}'`);
  });

  it('loads nothing from anywhere else, and lets no page frame the site', () => {
    expect({
      default: directive(production, 'default-src'),
      img: directive(production, 'img-src'),
      font: directive(production, 'font-src'),
      connect: directive(production, 'connect-src'),
      object: directive(production, 'object-src'),
      base: directive(production, 'base-uri'),
      form: directive(production, 'form-action'),
      frames: directive(production, 'frame-ancestors'),
      upgrade: directive(production, 'upgrade-insecure-requests'),
    }).toStrictEqual({
      default: "'self'",
      img: "'self' data:",
      font: "'self'",
      connect: "'self'",
      object: "'none'",
      base: "'none'",
      form: "'self' https://qvyiwmqswyertmqhqugc.supabase.co",
      frames: "'none'",
      upgrade: '',
    });
  });

  it('names one other origin, and only as somewhere a form may post: the news function', () => {
    const naming = cspDirectives({ nonce: NONCE, development: false }).filter(([, value]) =>
      /https?:|\*/u.test(value),
    );
    expect(naming).toStrictEqual([['form-action', `'self' ${NEWS_FUNCTION_ORIGIN}`]]);
  });

  it('loads no script, style, picture, font or data from any other origin: no analytics, no trackers', () => {
    const loading = cspDirectives({ nonce: NONCE, development: false }).filter(([name]) => LOADING.has(name));
    expect(loading).toHaveLength(LOADING.size);
    expect(loading.filter(([, value]) => /https?:|\*/u.test(value))).toStrictEqual([]);
  });

  it('lets next dev evaluate and restyle, and does not upgrade localhost to https', () => {
    expect({
      script: directive(development, 'script-src'),
      style: directive(development, 'style-src'),
      upgrade: directive(development, 'upgrade-insecure-requests'),
      connect: directive(development, 'connect-src'),
    }).toStrictEqual({
      script: `'self' 'nonce-${NONCE}' 'unsafe-eval'`,
      style: "'self' 'unsafe-inline'",
      upgrade: undefined,
      connect: "'self' ws:",
    });
  });

  it('is one header line: directives joined by "; ", no line breaks', () => {
    expect([/[\r\n]/u.test(production), production.endsWith(';')]).toStrictEqual([false, false]);
  });

  it.each(['', 'short', 'has space', "quote's", 'semi;colon', 'new\nline'])(
    'refuses %j as a nonce: it would break out of the header',
    (nonce) => {
      expect(() => contentSecurityPolicy({ nonce, development: false })).toThrow('not a usable nonce');
    },
  );

  it('lists each directive once', () => {
    const names = cspDirectives({ nonce: NONCE, development: false }).map(([name]) => name);
    expect(names).toHaveLength(new Set(names).size);
  });
});

describe('createNonce', () => {
  it('is base64 of at least 128 random bits', () => {
    const nonce = createNonce();
    expect([/^[A-Za-z0-9+/]+={0,2}$/u.test(nonce), atob(nonce).length >= 16]).toStrictEqual([true, true]);
  });

  it('is new every time', () => {
    const nonces = Array.from({ length: 50 }, () => createNonce());
    expect(new Set(nonces).size).toBe(50);
  });

  it('is always accepted by the policy', () => {
    expect(() => contentSecurityPolicy({ nonce: createNonce(), development: false })).not.toThrow();
  });
});

describe('the headers every response carries', () => {
  it('keeps the site on https for two years, subdomains included', () => {
    expect(header('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
  });

  it('sends no more than the origin to other sites, and nothing on a downgrade', () => {
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('cannot be framed, sniffed or handed device features', () => {
    expect({
      frame: header('X-Frame-Options'),
      sniff: header('X-Content-Type-Options'),
      opener: header('Cross-Origin-Opener-Policy'),
      permissions: header('Permissions-Policy'),
    }).toStrictEqual({
      frame: 'DENY',
      sniff: 'nosniff',
      opener: 'same-origin',
      permissions: 'camera=(), microphone=(), geolocation=()',
    });
  });

  it('holds no Content-Security-Policy: pages get theirs with a nonce, per request', () => {
    expect(header('Content-Security-Policy')).toBeUndefined();
  });
});

describe('the policy for responses that are data, not pages', () => {
  it('loads and runs nothing', () => {
    expect(DATA_CONTENT_SECURITY_POLICY).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});
