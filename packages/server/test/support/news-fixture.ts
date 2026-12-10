/**
 * A news subscriber for an owner, written the way the server writes it: the person's own opt-in
 * (nett.news_record_my_consent, after Auth confirmed their address), then the sync's record of the
 * Resend contact it made (the system path). For suites that need a row in every owner table.
 * Synthetic values only.
 */
import { withUser } from '../../src/db.ts';
import { sha256Hex } from '../../src/platform/tokens.ts';
import { testSql } from '../db/helpers.ts';

export async function seedNewsSubscriber(ownerId: string, opts: { contactId?: string } = {}): Promise<void> {
  await testSql()`update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = ${ownerId}`;
  await withUser(testSql(), { type: 'web', userId: ownerId }, async ({ tx }) => {
    await tx`select * from nett.news_record_my_consent(true, 'settings', 'settings-fixture', now())`;
  });
  const [claimed] = await testSql()<{ id: string; revision: string; epoch: string; email: string }[]>`
    select c.id, c.revision::text, c.sync_epoch::text as epoch, c.email from nett.news_subscribers s,
      lateral nett.news_claim_sync(now(), 1, s.id) c
    where s.owner_id = ${ownerId}`;
  if (claimed === undefined) throw new Error('seedNewsSubscriber: nothing to sync');
  await testSql()`
    select nett.news_finish_sync(${claimed.id}, ${claimed.revision}::bigint,
      ${opts.contactId ?? crypto.randomUUID()}, ${await sha256Hex(claimed.email)}, ${ownerId}, now(),
      'subscribed', ${testSql().json({ banks: [], setup: [] })}::jsonb, ${claimed.epoch}::bigint,
      'subscribed', '{}'::text[], null, true)`;
}
