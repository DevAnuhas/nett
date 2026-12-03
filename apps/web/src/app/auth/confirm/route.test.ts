/**
 * /auth/confirm is retired: whatever token hash it is given, it verifies nothing, looks nothing up
 * and answers alike (a page that told a live hash apart was an oracle for guessing links).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route.ts';

const SITE = 'https://nett.example';

function answer(query: string) {
  const response = GET(new NextRequest(`${SITE}/auth/confirm${query}`));
  return {
    status: response.status,
    location: response.headers.get('location'),
    cookies: response.cookies.getAll().length,
  };
}

describe('the retired /auth/confirm (GET)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends every request to sign-in alike, keeping a safe next, asking Auth nothing', () => {
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    const toPlan = { status: 307, location: `${SITE}/sign-in?next=%2Fplan`, cookies: 0 };
    expect([
      answer(`?token_hash=${'a1'.repeat(28)}&type=magiclink&next=%2Fplan`),
      answer(`?token_hash=${'f'.repeat(56)}&type=magiclink&next=%2Fplan`),
      answer('?token_hash=&type=signup&next=%2Fplan'),
      answer('?next=%2Fplan'),
    ]).toStrictEqual([toPlan, toPlan, toPlan, toPlan]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('never keeps an unsafe next', () => {
    expect(answer('?token_hash=x&next=%2F%2Fevil.example').location).toBe(`${SITE}/sign-in`);
  });
});
