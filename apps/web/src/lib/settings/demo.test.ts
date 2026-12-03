import { describe, expect, it } from 'vitest';
import { sectionActions } from './demo';

describe('sectionActions (Settings in the shared demo)', () => {
  it('offers the add action in a real workspace, with no note', () => {
    expect(sectionActions(false, 0)).toStrictEqual({ canAdd: true, note: null });
    expect(sectionActions(false, 3)).toStrictEqual({ canAdd: true, note: null });
  });

  it('hides the add action in the demo, and says why only where the section would look empty', () => {
    expect(sectionActions(true, 0)).toStrictEqual({ canAdd: false, note: 'Not available in the demo.' });
    expect(sectionActions(true, 2)).toStrictEqual({ canAdd: false, note: null });
  });
});
