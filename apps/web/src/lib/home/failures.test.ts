import { describe, expect, it } from 'vitest';
import type { Loaded } from '@/lib/data/load';
import { uiError } from '@/lib/ui-error';
import { homeFailures } from './failures';

const OK: Loaded<unknown> = { ok: true, data: null };
const BROKEN: Loaded<unknown> = { ok: false, error: uiError('unexpected') };
const NOT_READY: Loaded<unknown> = { ok: false, error: uiError('not_implemented') };

describe('homeFailures', () => {
  it('leaves a single failing section to say so itself', () => {
    expect(homeFailures([OK, OK, OK, OK])).toStrictEqual({ collapse: false, notice: null });
    expect(homeFailures([OK, BROKEN, OK, OK])).toStrictEqual({ collapse: false, notice: null });
  });

  it('collapses two or more failures into one notice that says only part failed', () => {
    const r = homeFailures([OK, BROKEN, BROKEN, OK]);
    expect(r.collapse).toBe(true);
    expect(r.notice).toMatchObject({ title: 'Parts of Home didn’t load', retryable: true });
  });

  it('says Home did not load when every section failed', () => {
    expect(homeFailures([BROKEN, BROKEN, BROKEN, BROKEN]).notice).toMatchObject({
      code: 'unexpected',
      title: 'Home didn’t load',
      retryable: true,
    });
  });

  it('stays calm when the parts are simply not built yet', () => {
    expect(homeFailures([NOT_READY, NOT_READY, NOT_READY, NOT_READY]).notice).toMatchObject({
      code: 'not_implemented',
      title: 'Not ready yet',
      retryable: false,
    });
  });

  it('leads with a real failure over a not-ready one', () => {
    expect(homeFailures([NOT_READY, BROKEN, OK, OK]).notice).toMatchObject({ code: 'unexpected' });
  });
});
