import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Sql } from '../../../src/db.ts';
import { dispatchAtAiDeadlines } from '../../../src/platform/dispatch.ts';

describe('category push deadlines', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts the fifth deadline pass even while the first send is pending', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first: { resolve?: () => void } = {};
    // oxlint-disable-next-line promise/avoid-new -- release the first send after the fifth pass
    const pending = new Promise<null>((resolve) => {
      first.resolve = () => {
        resolve(null);
      };
    });
    const earlier = Date.parse('2026-11-23T14:00:00Z');
    const deadlines = [...Array.from({ length: 5 }, (_, index) => new Date(earlier + index * 1000)), null];
    const next =
      vi.fn<
        (_query: TemplateStringsArray, _now: Date, after: Date | null) => Promise<{ deadline: Date | null }[]>
      >();
    for (const deadline of deadlines) next.mockResolvedValueOnce([{ deadline }]);
    const send = vi.fn<() => Promise<null>>().mockResolvedValue(null).mockReturnValueOnce(pending);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fake the only SQL tag this dispatcher calls
    const run = dispatchAtAiDeadlines(next as unknown as Sql, send);
    await vi.runAllTimersAsync();
    const callsWhilePending = send.mock.calls.length;
    first.resolve?.();
    await run;
    expect(callsWhilePending).toBe(5);
    expect(next.mock.calls.map((args) => args[2])).toStrictEqual([null, ...deadlines.slice(0, -1)]);
  });
});
