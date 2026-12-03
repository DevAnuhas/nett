import { describe, expect, it } from 'vitest';
import { autofillOutcome } from './use-passkey';

describe('autofillOutcome', () => {
  it('signs in when the background passkey autofill succeeds', () => {
    expect(autofillOutcome(null)).toBe('signed-in');
  });

  it('stays quiet on any autofill failure: nothing was pressed, so nothing is shown', () => {
    const failures = [
      { name: 'NotAllowedError' },
      { name: 'AbortError' },
      { code: 'webauthn_credential_not_found' },
      new Error('no passkey'),
      'rejected',
    ];
    for (const failure of failures) expect(autofillOutcome(failure)).toBe('stay-quiet');
  });
});
