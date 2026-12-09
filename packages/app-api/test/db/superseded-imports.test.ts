/**
 * GET /v1/imports and GET /v1/imports/:id after the app answers a held import (D-131 learned
 * formats): a file that names no account, imported again with the account the person chose. The
 * hold the reconcile took over is not listed, and its id answers with the reconciled import (the
 * server's rule, superseded-held.test.ts); a hold nobody answered still shows. Synthetic data only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  SIGNED_NEWEST_FIRST_CSV,
  SIGNED_NEWEST_FIRST_LAYOUT,
} from '@nett/core/formats/fixtures/statements.ts';
import { createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { signedLater } from '../../../server/test/db/formats/held-files.ts';
import { createBank, deps, learn, NOW, scripted } from '../../../server/test/db/formats/learn-kit.ts';
import { appApi, field, items, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';

interface Setup {
  user: TestUser;
  bank: string;
  learnedId: string;
  api: Api;
}

/** The listed imports, newest first, as [importId, status]. */
function listed(reply: Reply): unknown[][] {
  return items(reply, 'imports').map((i) => [field(i, 'importId'), field(i, 'status')]);
}

/** Uploads a statement as the app does; with the account the person chose, when they did. */
async function post(s: Setup, csv: string, accountId?: string): Promise<Reply> {
  return s.api.call(s.user, 'POST', '/v1/imports', {
    body: {
      fileName: 'statement.csv',
      contentBase64: btoa(csv),
      ...(accountId === undefined ? {} : { accountId }),
    },
  });
}

describe('the app’s imports after a held import is answered', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  /** A person whose bank's layout was learned on the web (SIGNED_NEWEST_FIRST_CSV, reconciled). */
  async function setup(label: string): Promise<Setup> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, { name: 'Sample savings', bankCode: 'samplebank' });
    const model = scripted(SIGNED_NEWEST_FIRST_LAYOUT);
    const learned = await learn(user, {
      bank,
      csv: SIGNED_NEWEST_FIRST_CSV,
      ports: model.ports,
      deps: deps(model.steps),
    });
    expect(learned.status).toBe('reconciled');
    if (learned.importId === null) throw new Error('the learned file has no import');
    return { user, bank, learnedId: learned.importId, api: await appApi({ now: tickingClock(NOW) }) };
  }

  it('lists the reconciled import, not the hold it took over, and answers the hold’s id with it', async () => {
    const s = await setup('app-sup-answered');
    const later = signedLater('SHOP');
    const held = await post(s, later);
    expect(held.body).toMatchObject({
      status: 'held',
      account: null,
      heldReason: { kind: 'account_not_named' },
    });
    const retried = await post(s, later, s.bank);
    expect(retried.body).toMatchObject({ status: 'reconciled', account: { id: s.bank } });

    const list = await s.api.call(s.user, 'GET', '/v1/imports');
    expect(listed(list)).toStrictEqual([
      [text(retried, 'importId'), 'reconciled'],
      [s.learnedId, 'reconciled'],
    ]);
    const heldById = await s.api.call(s.user, 'GET', `/v1/imports/${text(held, 'importId')}`);
    const reconciledById = await s.api.call(s.user, 'GET', `/v1/imports/${text(retried, 'importId')}`);
    expect(heldById.status).toBe(200);
    expect(heldById.body).toStrictEqual(reconciledById.body);
  });

  it('still lists a hold nobody answered, and reads it by id', async () => {
    const s = await setup('app-sup-unanswered');
    const held = await post(s, signedLater('SHOP'));
    // Another file reconciles after it: the hold's own file never did.
    const other = await post(s, signedLater('CAFE'), s.bank);
    expect([field(held, 'status'), field(other, 'status')]).toStrictEqual(['held', 'reconciled']);

    const list = await s.api.call(s.user, 'GET', '/v1/imports');
    expect(listed(list)).toStrictEqual([
      [text(other, 'importId'), 'reconciled'],
      [text(held, 'importId'), 'held'],
      [s.learnedId, 'reconciled'],
    ]);
    const heldById = await s.api.call(s.user, 'GET', `/v1/imports/${text(held, 'importId')}`);
    expect(heldById.body).toStrictEqual(held.body);
  });
});
