// @vitest-environment happy-dom
/**
 * The screen-size stub every sheet test uses: it answers each media query, and its resize tells each
 * listener what a browser's change event does (the new answer and the listener's own query), so a
 * listener that reads the event, like sonner's `({ matches }) => …`, works under a resize.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubViewport } from './sheet';

const SHEET_QUERY = '(min-width: 48rem)';
const DARK_QUERY = '(prefers-color-scheme: dark)';

interface Heard {
  matches: boolean;
  media: string;
}

/** Listens on `media` the way a component does, writing down each change event it is given. */
function listen(media: string, heard: Heard[]): (event: MediaQueryListEvent) => void {
  const listener = ({ matches, media: query }: MediaQueryListEvent): void => {
    heard.push({ matches, media: query });
  };
  globalThis.matchMedia(media).addEventListener('change', listener);
  return listener;
}

describe('stubViewport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('answers every query with the width it was given, and resize changes the answer', () => {
    const { resize } = stubViewport(true);
    const before = globalThis.matchMedia(SHEET_QUERY).matches;
    resize(false);
    expect([before, globalThis.matchMedia(SHEET_QUERY).matches]).toStrictEqual([true, false]);
  });

  it('tells each listener the new answer and its own query, as a browser’s change event does', () => {
    const { resize } = stubViewport(true);
    const heard: Heard[] = [];
    listen(SHEET_QUERY, heard);
    listen(DARK_QUERY, heard);
    resize(false);
    expect(heard).toStrictEqual([
      { matches: false, media: SHEET_QUERY },
      { matches: false, media: DARK_QUERY },
    ]);
  });

  it('tells a removed listener nothing', () => {
    const { resize } = stubViewport(true);
    const heard: Heard[] = [];
    const listener = listen(SHEET_QUERY, heard);
    globalThis.matchMedia(SHEET_QUERY).removeEventListener('change', listener);
    resize(false);
    expect(heard).toStrictEqual([]);
  });

  it('removes a listener from the one query it is removed from: on another query it still hears', () => {
    const { resize } = stubViewport(true);
    const heard: Heard[] = [];
    const listener = listen(SHEET_QUERY, heard);
    globalThis.matchMedia(DARK_QUERY).addEventListener('change', listener);
    globalThis.matchMedia(SHEET_QUERY).removeEventListener('change', listener);
    resize(false);
    expect(heard).toStrictEqual([{ matches: false, media: DARK_QUERY }]);
  });

  it('tells listeners only when the answer changes, as a browser does', () => {
    const { resize } = stubViewport(true);
    const heard: Heard[] = [];
    listen(SHEET_QUERY, heard);
    resize(true);
    resize(false);
    resize(false);
    expect(heard).toStrictEqual([{ matches: false, media: SHEET_QUERY }]);
  });

  it('returns an object, not a function, which beforeEach(() => stubViewport(true)) would run as a teardown', () => {
    expect(stubViewport(true)).toBeTypeOf('object');
  });
});
