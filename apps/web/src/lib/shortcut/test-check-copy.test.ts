import { describe, expect, it } from 'vitest';
import { SHORTCUT_NAME } from './file';
import { testCheckCopy } from './test-check-copy';

const ZONE = 'Asia/Colombo';

describe('testCheckCopy', () => {
  it('says nothing aloud before the first listen, and offers to listen', () => {
    const copy = testCheckCopy({ kind: 'idle' }, 'iPhone 15', ZONE);
    expect(copy.title).toBe('');
    expect(copy.action).toBe('Listen for an alert');
  });

  it('names the device while listening, with no button to press twice', () => {
    const copy = testCheckCopy(
      { kind: 'listening', since: '2026-12-02T03:30:00.000Z', until: 0, polls: 0 },
      'iPhone 15',
      ZONE,
    );
    expect(copy).toMatchObject({ glyph: 'estimated', title: 'Listening for iPhone 15…', action: null });
  });

  it('turns green with the landing time in the owner’s time zone', () => {
    const copy = testCheckCopy({ kind: 'heard', at: '2026-12-02T09:04:00.000Z' }, 'iPhone 15', ZONE);
    expect(copy).toMatchObject({ glyph: 'verified', title: 'Heard from iPhone 15 at 2:34 PM', action: null });
  });

  it('is kind when nothing came: tips and another go, no alarm glyph', () => {
    const copy = testCheckCopy({ kind: 'quiet' }, 'iPhone 15', ZONE);
    expect(copy).toMatchObject({ glyph: null, title: 'Nothing from iPhone 15 yet', action: 'Listen again' });
    expect(copy.tips).toStrictEqual([
      `Automation is on for ${SHORTCUT_NAME} and Confirm Before Run is off (on iOS 26: the Message automation runs ${SHORTCUT_NAME} and is set to Run Immediately).`,
      `You chose Always Allow when iOS asked whether ${SHORTCUT_NAME} may connect.`,
      'You pasted the whole token when Shortcuts asked for it.',
      'The message was a bank alert: the shortcut sends nothing else, by design.',
    ]);
  });

  it('says plainly when the check itself failed', () => {
    const copy = testCheckCopy({ kind: 'failed' }, 'iPhone 15', ZONE);
    expect(copy).toMatchObject({
      glyph: 'mismatch',
      title: 'Nett could not check just now',
      action: 'Listen again',
    });
  });
});
