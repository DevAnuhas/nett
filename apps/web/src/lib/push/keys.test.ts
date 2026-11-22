import { describe, expect, it } from 'vitest';
import { base64UrlToBytes, pushState } from './keys.ts';
import type { PushEnvironment } from './keys.ts';

describe('base64UrlToBytes', () => {
  it('decodes url-safe base64 without padding', () => {
    expect([...base64UrlToBytes('AQID_-8')]).toStrictEqual([1, 2, 3, 255, 239]);
  });

  it('decodes a 65-byte VAPID key', () => {
    const key = `B${'A'.repeat(86)}`;
    expect(base64UrlToBytes(key)).toHaveLength(65);
  });
});

describe('pushState', () => {
  const base: PushEnvironment = {
    supported: true,
    ios: false,
    standalone: false,
    hasKey: true,
    permission: 'default',
    subscribed: false,
  };

  it('asks iPhone users to install first, whatever else is true', () => {
    expect(pushState({ ...base, ios: true })).toBe('needs-install');
    expect(pushState({ ...base, ios: true, standalone: true })).toBe('off');
  });

  it('reports what blocks push', () => {
    expect(pushState({ ...base, supported: false })).toBe('unsupported');
    expect(pushState({ ...base, hasKey: false })).toBe('not-configured');
    expect(pushState({ ...base, permission: 'denied' })).toBe('denied');
  });

  it('is on once subscribed', () => {
    expect(pushState({ ...base, permission: 'granted', subscribed: true })).toBe('on');
  });
});
