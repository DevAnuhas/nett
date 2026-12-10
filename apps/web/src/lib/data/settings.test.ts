/**
 * Settings' unread bank messages (D-131): while format learning is off nothing is read, so Settings
 * shows no trigger to learn from them, and no message's text is loaded. Settings' passkeys: read with
 * the page, and never held longer than the page's other reads, so a Supabase Auth that does not
 * answer leaves the section saying so rather than the whole page waiting.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEARNING_OFF } from '@/lib/settings/learn-sms';
import { deferred } from '@/lib/testing/deferred';
import { uiError } from '@/lib/ui-error';
import { loadUnreadSms, PASSKEY_READ_TIMEOUT_MS, readPasskeys } from './settings';

describe('loadUnreadSms', () => {
  it('reads nothing while learning is off: no messages, no trigger', async () => {
    await expect(loadUnreadSms(() => false)).resolves.toStrictEqual({ ok: true, data: LEARNING_OFF });
  });
});

/** The server log's lines while `run` runs (the one sink: console.error). */
async function logged(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
  await run();
  return lines;
}

describe('readPasskeys', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('gives up on a Supabase Auth that never answers, at the deadline: the section says it could not load', async () => {
    vi.useFakeTimers();
    const lines = await logged(async () => {
      const read = readPasskeys(async () => deferred<never>().promise, PASSKEY_READ_TIMEOUT_MS);
      const stillWaiting = Symbol('still waiting');
      await vi.advanceTimersByTimeAsync(PASSKEY_READ_TIMEOUT_MS - 1);
      // An answer already settled wins the race; a read still waiting loses it to the marker.
      const beforeTheDeadline = await Promise.race([read, Promise.resolve(stillWaiting)]);
      await vi.advanceTimersByTimeAsync(1);
      await expect(read).resolves.toStrictEqual({ ok: false, error: uiError('unexpected') });
      expect(beforeTheDeadline).toBe(stillWaiting);
    });
    expect(lines).toStrictEqual([
      `[nett:settings.passkeys] Error: no Supabase Auth answer within ${PASSKEY_READ_TIMEOUT_MS} ms`,
    ]);
  });

  it('reads a refusal from Supabase Auth as could not load', async () => {
    const lines = await logged(async () => {
      await expect(
        readPasskeys(
          async () => ({ data: null, error: new Error('Auth session missing!') }),
          PASSKEY_READ_TIMEOUT_MS,
        ),
      ).resolves.toStrictEqual({ ok: false, error: uiError('unexpected') });
    });
    expect(lines).toStrictEqual(['[nett:settings.passkeys] Error: Auth session missing!']);
  });

  it("shows Supabase Auth's list as the section shows it", async () => {
    await expect(
      readPasskeys(
        async () => ({
          data: [{ id: '0b3f1c2e-0020-4000-8000-0000000000a3', created_at: '2026-11-02T09:00:00+05:30' }],
          error: null,
        }),
        PASSKEY_READ_TIMEOUT_MS,
      ),
    ).resolves.toStrictEqual({
      ok: true,
      data: [
        {
          id: '0b3f1c2e-0020-4000-8000-0000000000a3',
          name: 'Passkey',
          createdAt: '2026-11-02T09:00:00+05:30',
          lastUsedAt: null,
        },
      ],
    });
  });
});
