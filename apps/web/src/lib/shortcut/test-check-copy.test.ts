import { describe, expect, it } from 'vitest';
import { testCheckCopy } from './test-check-copy';

const ZONE = 'Asia/Colombo';

describe('testCheckCopy', () => {
  it('says nothing aloud before the first listen, and offers to listen', () => {
    const copy = testCheckCopy({ kind: 'idle' }, 'iPhone 15', ZONE);
    expect(copy.title).toBe('');
    expect(copy.action).toBe('Listen for a test SMS');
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
    expect(copy.tips).toHaveLength(3);
  });

  it('says plainly when the check itself failed', () => {
    const copy = testCheckCopy({ kind: 'failed' }, 'iPhone 15', ZONE);
    expect(copy).toMatchObject({
      glyph: 'mismatch',
      title: 'nett could not check just now',
      action: 'Listen again',
    });
  });
});
