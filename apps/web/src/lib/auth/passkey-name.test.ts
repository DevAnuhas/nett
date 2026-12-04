import { describe, expect, it } from 'vitest';
import {
  MAX_PASSKEY_NAME,
  PASSKEY_NAME_PROBLEM,
  passkeyName,
  renameRefusal,
  renamedPasskey,
} from './passkey-name';

describe('passkeyName', () => {
  it('shows a passkey’s own name, trimmed, or Passkey when it has none', () => {
    expect([passkeyName(' iPhone '), passkeyName(null), passkeyName('   ')]).toStrictEqual([
      'iPhone',
      'Passkey',
      'Passkey',
    ]);
  });
});

describe('renamedPasskey', () => {
  it('saves the name trimmed', () => {
    expect(renamedPasskey('  Work laptop  ')).toBe('Work laptop');
  });

  it('keeps up to 120 characters, counted as the field counts them', () => {
    expect(renamedPasskey('x'.repeat(MAX_PASSKEY_NAME))).toHaveLength(120);
    expect(renamedPasskey('x'.repeat(MAX_PASSKEY_NAME + 1))).toBeNull();
    // An emoji is two UTF-16 units, as an input's maxLength counts it.
    expect(renamedPasskey('🔑'.repeat(60))).not.toBeNull();
    expect(renamedPasskey('🔑'.repeat(61))).toBeNull();
  });

  it('refuses an empty name, in the app’s words', () => {
    expect([renamedPasskey(''), renamedPasskey('   ')]).toStrictEqual([null, null]);
    expect(PASSKEY_NAME_PROBLEM).toBe('Give the passkey a name of up to 120 characters.');
  });
});

describe('renameRefusal', () => {
  it('tells a passkey removed elsewhere and a refused name from a failure to retry', () => {
    expect([404, 400, 500, 429, 401, undefined].map((status) => renameRefusal(status))).toStrictEqual([
      'gone',
      'name',
      'failed',
      'failed',
      'failed',
      'failed',
    ]);
  });
});
