import { describe, expect, it } from 'vitest';
import { CODE_LIFETIME_SECONDS } from './limits';
import { emailStepCopy, parseEmailCodes } from './sign-in-mode';

function allText(copy: ReturnType<typeof emailStepCopy>): string {
  return [copy.submit, copy.submitting, copy.passkeyHint, copy.sent?.title ?? '', copy.sent?.body ?? ''].join(
    ' ',
  );
}

describe('parseEmailCodes', () => {
  it('turns codes on only for the exact value "on"', () => {
    expect(parseEmailCodes('on')).toBe(true);
    for (const value of [undefined, '', 'off', 'On', 'ON', 'true', '1', ' on']) {
      expect(parseEmailCodes(value)).toBe(false);
    }
  });
});

describe('emailStepCopy', () => {
  it('with codes off never asks for a code, because the live email carries only a link', () => {
    const copy = emailStepCopy(false);
    expect(copy.offersHaveCode).toBe(false);
    expect(allText(copy)).not.toMatch(/code/iu);
    expect(copy.submit).toBe('Email me a sign-in link');
  });

  it('with codes off says how long the link works, from the same lifetime the hosted config uses', () => {
    const copy = emailStepCopy(false);
    expect(copy.sent?.body).toContain(`${CODE_LIFETIME_SECONDS / 60} minutes`);
    expect(copy.sent?.body).toMatch(/passkey/u);
  });

  it('with codes on offers the code step and "I have a code"', () => {
    const copy = emailStepCopy(true);
    expect(copy.offersHaveCode).toBe(true);
    expect(copy.sent).toBeNull();
    expect(copy.submit).toBe('Email me a code');
  });
});
