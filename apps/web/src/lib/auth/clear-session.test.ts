/**
 * Clearing this browser's session after its account was deleted (D-107): the account and every
 * session already went with it, so there is nothing to ask Auth. Only the cookies @supabase/ssr
 * keeps this project's session in are cleared, with no network call that could leave a finished
 * deletion on the error page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionCookieKit } from '@/lib/testing/session-cookies';
import { clearSessionCookies } from './clear-session';

interface Written {
  name: string;
  value: string;
  options: { path?: string; maxAge?: number };
}

/** A cookie store holding `names`, recording every cookie set on it. */
function store(names: string[]) {
  const written: Written[] = [];
  return {
    written,
    getAll: () => names.map((name) => ({ name, value: 'synthetic' })),
    set: (name: string, value: string, options: Written['options']) => {
      written.push({ name, value, options });
    },
  };
}

describe('clearSessionCookies', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('expires exactly this project’s session cookies, its sign-in verifier included, and asks nobody', async () => {
    const kit = await sessionCookieKit();
    const cookies = await kit.cookiesFor({ sub: crypto.randomUUID() });
    const session = cookies.map((c) => c.name);
    const key = `sb-${new URL(kit.supabaseUrl).hostname.split('.')[0]}-auth-token`;
    const others = ['nett-passkey-offer', 'sb-anotherproject-auth-token', `${key}-extra`, `x${key}`];
    const jar = store([...session, `${key}-code-verifier`, ...others]);
    const fetched = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetched);
    clearSessionCookies(jar, kit.supabaseUrl);
    expect({
      cleared: jar.written.map((w) => w.name).toSorted(),
      expired: [
        ...new Set(jar.written.map((w) => JSON.stringify([w.value, w.options.maxAge, w.options.path]))),
      ],
      fetched: fetched.mock.calls.length,
    }).toStrictEqual({
      cleared: [...session, `${key}-code-verifier`].toSorted(),
      expired: [JSON.stringify(['', 0, '/'])],
      fetched: 0,
    });
  });

  it('clears a session split into chunks (.0, .1) as well as a whole one', () => {
    const url = 'https://abcdefghijklmnop.supabase.co';
    const key = 'sb-abcdefghijklmnop-auth-token';
    const jar = store([`${key}.0`, `${key}.1`, key]);
    clearSessionCookies(jar, url);
    expect(jar.written.map((w) => w.name)).toStrictEqual([`${key}.0`, `${key}.1`, key]);
  });
});
