/**
 * With learning switched off nothing is read, built or sent (docs/learned-formats.md §2.5, §10):
 * the use-case refuses `ai_unavailable` off before it touches the database (its one audit row
 * aside), the request builder or the model port, for a CSV, an XLSX and a PDF; the offer answers
 * nothing and reads nothing; a locked PDF's password reaches nothing the test captured. The same
 * cases run under `deno test` (learn-off.deno.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  learnWithLearningOff,
  lockedPdfWithLearningOff,
  mentionsOfPassword,
  OFF_FILES,
  offerWithLearningOff,
} from './support/off-cases.ts';

describe('learnStatementFormat with the switch off', () => {
  it.each(OFF_FILES)('refuses $name before reading, building or sending anything', async (file) => {
    const watched = await learnWithLearningOff(file);
    expect(watched.error).toMatchObject({ code: 'ai_unavailable', reason: 'off' });
    expect({ calls: watched.calls, built: watched.built }).toStrictEqual({ calls: [], built: 0 });
    // Only the refusal's audit row tried the database.
    expect(watched.touched).toStrictEqual(['begin']);
  });
});

describe('learnOffer with the switch off', () => {
  it.each(OFF_FILES)('offers nothing for $name and reads nothing, even with a model port', async (file) => {
    const { offer, watched } = await offerWithLearningOff(file);
    expect(offer).toBeNull();
    expect(watched).toMatchObject({ touched: [], calls: [], built: 0, error: null });
  });
});

describe('a locked PDF with learning off', () => {
  it('is opened with its password, refused before anything is built, and the password is nowhere', async () => {
    const { watched, opened } = await lockedPdfWithLearningOff();
    expect(opened).toBe(1);
    expect(watched.error).toMatchObject({ code: 'ai_unavailable', reason: 'off' });
    expect({ calls: watched.calls, built: watched.built, touched: watched.touched }).toStrictEqual({
      calls: [],
      built: 0,
      touched: ['begin'],
    });
    expect(mentionsOfPassword(watched)).toBe(0);
  });
});
