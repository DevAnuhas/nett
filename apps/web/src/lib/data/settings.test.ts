/**
 * Settings' unread bank messages (D-131): while format learning is off nothing is read, so Settings
 * shows no trigger to learn from them, and no message's text is loaded.
 */
import { describe, expect, it } from 'vitest';
import { LEARNING_OFF } from '@/lib/settings/learn-sms';
import { loadUnreadSms } from './settings';

describe('loadUnreadSms', () => {
  it('reads nothing while learning is off: no messages, no trigger', async () => {
    await expect(loadUnreadSms(() => false)).resolves.toStrictEqual({ ok: true, data: LEARNING_OFF });
  });
});
