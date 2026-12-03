/**
 * The code check is refused on the server while email codes are off (D-046). The live email then
 * carries only a link, but Supabase still mints a 6-digit code with every link email: a check that
 * reached Supabase would let anyone who can post the server action guess it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODES_OFF, verifySignInCode } from './verify-code';

describe('verifySignInCode', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('with codes off refuses every code before Supabase is asked', async () => {
    vi.stubEnv('NETT_EMAIL_CODES', '');
    vi.stubEnv('NETT_UI_FIXTURES', '');
    // Reaching Supabase would need a request scope (cookies()) and reject here instead.
    const results = await Promise.all(
      ['000000', '123456', '123 456'].map(async (code) => verifySignInCode('owner@example.com', code)),
    );
    expect(results).toStrictEqual([CODES_OFF, CODES_OFF, CODES_OFF]);
  });

  it('with codes off refuses even the dev fixture code', async () => {
    vi.stubEnv('NETT_EMAIL_CODES', 'off');
    vi.stubEnv('NETT_UI_FIXTURES', '1');
    await expect(verifySignInCode('owner@example.com', '000000')).resolves.toStrictEqual(CODES_OFF);
  });

  it('never words the codes-off refusal as a code to enter', () => {
    expect(CODES_OFF).toMatchObject({ status: 'error' });
    expect(Object.values(CODES_OFF).join(' ')).not.toMatch(/code/iu);
  });

  it('with codes on still checks the input and asks for six digits', async () => {
    vi.stubEnv('NETT_EMAIL_CODES', 'on');
    vi.stubEnv('NETT_UI_FIXTURES', '1');
    await expect(verifySignInCode('owner@example.com', '12')).resolves.toStrictEqual({
      status: 'error',
      message: 'Enter the 6-digit code from the email.',
    });
    await expect(verifySignInCode('owner@example.com', '111111')).resolves.toStrictEqual({
      status: 'rejected',
    });
  });
});
