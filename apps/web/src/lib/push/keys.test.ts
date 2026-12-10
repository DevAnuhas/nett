import { describe, expect, it } from 'vitest';
import { base64UrlToBytes, pushState, pushStateAtOnce, rememberedOnOff } from './keys.ts';
import type { PushEnvironment, PushEnvironmentAtOnce } from './keys.ts';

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

const FLAGS = [false, true] as const;
const PERMISSIONS = ['default', 'granted', 'denied'] as const;

/** Every device pushStateAtOnce can meet: 2 × 2 × 2 × 2 × 3. */
function everyDevice(): PushEnvironmentAtOnce[] {
  return FLAGS.flatMap((supported) =>
    FLAGS.flatMap((ios) =>
      FLAGS.flatMap((standalone) =>
        FLAGS.flatMap((hasKey) =>
          PERMISSIONS.map((permission) => ({ supported, ios, standalone, hasKey, permission })),
        ),
      ),
    ),
  );
}

/**
 * Whether pushStateAtOnce agrees with pushState for this device, subscribed or not: where it decides,
 * pushState says the same either way; where it leaves it, pushState says on or off.
 */
function agreesWithPushState(env: PushEnvironmentAtOnce): boolean {
  const atOnce = pushStateAtOnce(env);
  const answers = FLAGS.map((subscribed) => pushState({ ...env, subscribed }));
  return atOnce === null
    ? answers.every((state) => state === 'on' || state === 'off')
    : answers.every((state) => state === atOnce);
}

describe('pushStateAtOnce', () => {
  const base: PushEnvironmentAtOnce = {
    supported: true,
    ios: false,
    standalone: false,
    hasKey: true,
    permission: 'default',
  };

  it('decides every state that does not wait on the subscription', () => {
    expect([
      pushStateAtOnce({ ...base, ios: true }),
      pushStateAtOnce({ ...base, supported: false }),
      pushStateAtOnce({ ...base, hasKey: false }),
      pushStateAtOnce({ ...base, permission: 'denied' }),
    ]).toStrictEqual(['needs-install', 'unsupported', 'not-configured', 'denied']);
  });

  it('leaves on and off to the subscription', () => {
    expect([
      pushStateAtOnce(base),
      pushStateAtOnce({ ...base, permission: 'granted' }),
      pushStateAtOnce({ ...base, ios: true, standalone: true }),
    ]).toStrictEqual([null, null, null]);
  });

  it('agrees with pushState on every device, whatever the subscription turns out to be', () => {
    expect([everyDevice().length, everyDevice().filter((env) => !agreesWithPushState(env))]).toStrictEqual([
      48,
      [],
    ]);
  });
});

describe('rememberedOnOff', () => {
  it('reads back on and off only', () => {
    expect(['on', 'off', null, '', 'denied', 'ON'].map((value) => rememberedOnOff(value))).toStrictEqual([
      'on',
      'off',
      null,
      null,
      null,
      null,
    ]);
  });
});
