/** Profile form parsing, and how a refused profile change reads. Pure. */
import { readDecimal } from '@nett/core/money.ts';
import type { NettError } from '@nett/server/errors.ts';

export const PROFILE_WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
].map((label, i) => ({ value: String(i), label }));

export const PROFILE_HOURS = Array.from({ length: 24 }, (_, h) => {
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return { value: String(h), label: `${twelve}:00 ${h < 12 ? 'AM' : 'PM'}` };
});

export interface ProfilePatch {
  displayName: string | null;
  timeZone: string;
  pushThresholdMajor: number;
  digestHour: number;
  cashCheckWeekday: number;
}

function text(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

/** '10,000' -> 10000. Commas only between thousands (`readDecimal`): '2,5' is refused, not 25. */
function wholeNumber(value: string, min: number, max: number): number | null {
  const read = readDecimal(value);
  if (!read.ok || read.fraction !== '') return null;
  const n = Number(read.whole);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

/** Null when any number is out of range. Names are optional; an empty one clears it. */
export function profilePatch(data: FormData): ProfilePatch | null {
  const threshold = wholeNumber(text(data, 'pushThreshold'), 0, 100_000_000);
  const digestHour = wholeNumber(text(data, 'digestHour'), 0, 23);
  const weekday = wholeNumber(text(data, 'cashCheckWeekday'), 0, 6);
  const timeZone = text(data, 'timeZone');
  if (threshold === null || digestHour === null || weekday === null || timeZone === '') return null;
  const name = text(data, 'displayName');
  return {
    displayName: name === '' ? null : name.slice(0, 80),
    timeZone,
    pushThresholdMajor: threshold,
    digestHour,
    cashCheckWeekday: weekday,
  };
}

/**
 * A refused profile change, in the server's words when they say why: the demo's AI settings are
 * fixed (D-123). Anything else keeps the default copy.
 */
export function profileRefusal(error: NettError): { title: string; message: string } | undefined {
  return error.code === 'permission_denied' ? { title: 'Not saved', message: error.message } : undefined;
}
