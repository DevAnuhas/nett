import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import { profilePatch, profileRefusal, PROFILE_HOURS } from './profile.ts';

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
}

const VALID = {
  displayName: ' Dilan ',
  timeZone: 'Asia/Colombo',
  pushThreshold: '10,000',
  digestHour: '20',
  cashCheckWeekday: '0',
};

describe('profilePatch', () => {
  it('reads a valid form, trimming the name', () => {
    expect(profilePatch(form(VALID))).toStrictEqual({
      displayName: 'Dilan',
      timeZone: 'Asia/Colombo',
      pushThresholdMajor: 10_000,
      digestHour: 20,
      cashCheckWeekday: 0,
    });
  });

  it('clears an empty name', () => {
    expect(profilePatch(form({ ...VALID, displayName: '  ' }))?.displayName).toBeNull();
  });

  it.each([
    ['pushThreshold', '10.5'],
    ['pushThreshold', '-1'],
    ['digestHour', '24'],
    ['cashCheckWeekday', '7'],
    ['timeZone', ''],
    ['pushThreshold', '2,5'],
    ['pushThreshold', '1,00,000'],
    ['pushThreshold', ',5'],
    ['pushThreshold', '10,'],
    ['pushThreshold', '1,2345'],
  ])('refuses %s = %j', (key, value) => {
    expect(profilePatch(form({ ...VALID, [key]: value }))).toBeNull();
  });
});

describe('profile hour labels', () => {
  it('labels hours on a 12-hour clock', () => {
    expect(PROFILE_HOURS[0]?.label).toBe('12:00 AM');
    expect(PROFILE_HOURS[20]?.label).toBe('8:00 PM');
  });
});

describe('profileRefusal', () => {
  it('says why in the server’s words when the demo refuses an AI change, and leaves other refusals to the defaults', () => {
    const demo = new NettError('permission_denied', 'AI settings are not available in the demo workspace');
    expect([
      profileRefusal(demo),
      profileRefusal(new NettError('invalid_input', 'digestHour must be 0 to 23')),
    ]).toStrictEqual([
      { title: 'Not saved', message: 'AI settings are not available in the demo workspace' },
      undefined,
    ]);
  });
});
