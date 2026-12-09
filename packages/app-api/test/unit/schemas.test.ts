/** App-only input schemas, and the MCP schemas the app reuses as they apply to app bodies. */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { INSTITUTIONS, institutionSupport } from '@nett/core/institutions.ts';
import type { ProfilePatch } from '@nett/server/access.ts';
import { normalizePushToken } from '../../src/push-tokens.ts';
import {
  addTransactionBody,
  agentTokenBody,
  answerGroupBody,
  answerQuestionInput,
  auditQuery,
  editTransactionBody,
  importsQuery,
  profilePatch,
  pushTokenBody,
  receiptBody,
  refileBody,
  refilePreviewQuery,
  smsSenderBody,
  updateAccountBody,
  voidBody,
} from '../../src/schemas.ts';
import { QUERY_LIMITS } from '../../src/limits.ts';
import type { Institution } from '@nett/core/institutions.ts';
import { institutionView, institutionViews } from '../../src/views.ts';
import institutionsFixture from '../../fixtures/get-institutions.json' with { type: 'json' };

const ID = '5f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';
const TOKEN = 'a1'.repeat(32);

describe('profilePatch', () => {
  it('takes the four settings the app edits, trimming the name', () => {
    expect(
      profilePatch.parse({
        displayName: '  Sam  ',
        pushThresholdMajor: 5000,
        digestHour: 21,
        cashCheckWeekday: 0,
      }),
    ).toStrictEqual({ displayName: 'Sam', pushThresholdMajor: 5000, digestHour: 21, cashCheckWeekday: 0 });
    expect(profilePatch.parse({ displayName: null })).toStrictEqual({ displayName: null });
  });

  it('refuses an empty patch, unknown fields and out-of-range values', () => {
    const refused = [
      {},
      { timeZone: 'Asia/Colombo' },
      { digestHour: 24 },
      { cashCheckWeekday: 7 },
      { pushThresholdMajor: 100_000_001 },
      { pushThresholdMajor: 1.5 },
    ];
    expect(refused.filter((patch) => profilePatch.safeParse(patch).success)).toStrictEqual([]);
  });

  it('takes setup flags as the web’s onboarding writes them, alone or with settings, true or false', () => {
    const all = {
      accountsDone: true,
      shortcutDone: false,
      firstImportDone: true,
      agentDone: false,
      dismissed: true,
    };
    expect(profilePatch.parse({ onboarding: all })).toStrictEqual({ onboarding: all });
    expect(profilePatch.parse({ onboarding: { dismissed: false } })).toStrictEqual({
      onboarding: { dismissed: false },
    });
    expect(profilePatch.parse({ digestHour: 7, onboarding: {} })).toStrictEqual({
      digestHour: 7,
      onboarding: {},
    });
  });

  it('refuses an onboarding that changes nothing, derived or unknown flags and non-booleans', () => {
    const refused = [
      { onboarding: {} },
      { onboarding: null },
      { onboarding: true },
      { onboarding: { continued: { accountsDone: true } } },
      { onboarding: { setupDone: true } },
      { onboarding: { accountsDone: 'yes' } },
      { onboarding: { dismissed: 1 } },
    ];
    expect(refused.filter((patch) => profilePatch.safeParse(patch).success)).toStrictEqual([]);
  });

  it('takes trackFrom as the web’s settings action does: a YYYY-MM-DD string, alone or with flags', () => {
    expect(profilePatch.parse({ trackFrom: '2026-11-01' })).toStrictEqual({ trackFrom: '2026-11-01' });
    expect(profilePatch.parse({ trackFrom: '2026-12-01', onboarding: { accountsDone: true } })).toStrictEqual(
      {
        trackFrom: '2026-12-01',
        onboarding: { accountsDone: true },
      },
    );
    // The shape only, as updateProfileAction: access.updateProfile refuses a day that is not real
    // or is after today in the owner's zone (requireTrackFrom).
    expect(profilePatch.parse({ trackFrom: '2026-02-30' })).toStrictEqual({ trackFrom: '2026-02-30' });
  });

  it('refuses a trackFrom the web refuses: no clearing, no other formats', () => {
    const refused = [
      { trackFrom: null },
      { trackFrom: '' },
      { trackFrom: '2026-1-01' },
      { trackFrom: '01-11-2026' },
      { trackFrom: '2026-11-01T00:00:00Z' },
      { trackFrom: 20_261_101 },
    ];
    expect(refused.filter((patch) => profilePatch.safeParse(patch).success)).toStrictEqual([]);
  });

  it('has exactly the onboarding flags access.updateProfile takes', () => {
    type AppFlags = NonNullable<z.infer<typeof profilePatch>['onboarding']>;
    type ServerFlags = NonNullable<ProfilePatch['onboarding']>;
    expectTypeOf<keyof AppFlags>().toEqualTypeOf<keyof ServerFlags>();
    expectTypeOf<Required<AppFlags>>().toEqualTypeOf<Required<ServerFlags>>();
  });
});

describe('editTransactionBody', () => {
  it('takes a classification, a project, a description and a note', () => {
    const body = {
      classify: { type: 'categorize', categoryId: ID },
      projectId: null,
      description: 'Lunch',
      note: null,
      saveAsRule: true,
    };
    expect(editTransactionBody.parse(body)).toStrictEqual(body);
  });

  it('refuses an empty edit, saveAsRule without classify, and transactionId in the body', () => {
    expect(editTransactionBody.safeParse({}).success).toBe(false);
    expect(editTransactionBody.safeParse({ saveAsRule: true }).success).toBe(false);
    expect(editTransactionBody.safeParse({ description: 'x', saveAsRule: true }).success).toBe(false);
    expect(editTransactionBody.safeParse({ transactionId: ID, description: 'x' }).success).toBe(false);
  });

  it('checks the classification like a rule action', () => {
    expect(editTransactionBody.safeParse({ classify: { type: 'categorize' } }).success).toBe(false);
    expect(
      editTransactionBody.safeParse({
        classify: { type: 'split', categoryId: ID, myWeight: 1, shares: [{ personId: ID, weight: 1 }] },
      }).success,
    ).toBe(true);
    expect(editTransactionBody.safeParse({ classify: { type: 'tag', projectId: ID } }).success).toBe(true);
  });
});

describe('refile (Change category that saves a rule)', () => {
  it('refileBody: a category id only (strict, like the other app-only bodies)', () => {
    expect(refileBody.parse({ categoryId: ID })).toStrictEqual({ categoryId: ID });
    expect(refileBody.safeParse({}).success).toBe(false);
    expect(refileBody.safeParse({ categoryId: 'groceries' }).success).toBe(false);
    expect(refileBody.safeParse({ categoryId: ID, saveAsRule: false }).success).toBe(false);
    expect(refileBody.safeParse({ categoryId: ID, transactionId: ID }).success).toBe(false);
  });

  it('lower-cases ids, so an upper-case UUID (Swift uuidString) finds the same row', () => {
    expect({
      body: refileBody.parse({ categoryId: ID.toUpperCase() }),
      query: refilePreviewQuery.parse({ categoryId: ID.toUpperCase() }),
    }).toStrictEqual({ body: { categoryId: ID }, query: { categoryId: ID } });
  });

  it('refilePreviewQuery: the category it would be filed under, required', () => {
    expect(refilePreviewQuery.parse({ categoryId: ID })).toStrictEqual({ categoryId: ID });
    expect(refilePreviewQuery.safeParse({}).success).toBe(false);
    expect(refilePreviewQuery.safeParse({ categoryId: 'x' }).success).toBe(false);
  });
});

describe('answerQuestionInput (MCP resolve_question with the path id)', () => {
  it('takes an option or a custom answer, never both', () => {
    expect(answerQuestionInput.safeParse({ questionId: ID, optionId: 'o1' }).success).toBe(true);
    expect(
      answerQuestionInput.safeParse({ questionId: ID, custom: { type: 'categorize', categoryId: ID } })
        .success,
    ).toBe(true);
    expect(
      answerQuestionInput.safeParse({
        questionId: ID,
        optionId: 'o1',
        custom: { type: 'categorize', categoryId: ID },
      }).success,
    ).toBe(false);
    expect(answerQuestionInput.safeParse({ questionId: ID }).success).toBe(false);
  });
});

describe('answerGroupBody (AnswerGroupInput)', () => {
  it('takes { groupKey, answer: { optionId } | { custom }, questionId? }', () => {
    expect(
      answerGroupBody.safeParse({ groupKey: 'm:out:sample cafe', answer: { optionId: 'o1' } }).success,
    ).toBe(true);
    expect(
      answerGroupBody.safeParse({
        groupKey: 'm:out:sample cafe',
        questionId: ID,
        answer: { custom: { type: 'categorize', categoryId: ID }, saveAsRule: true },
      }).success,
    ).toBe(true);
  });

  it('refuses the flat MCP shape and an answer with both or neither', () => {
    expect(answerGroupBody.safeParse({ groupKey: 'k', optionId: 'o1' }).success).toBe(false);
    expect(answerGroupBody.safeParse({ groupKey: 'k', answer: {} }).success).toBe(false);
    expect(answerGroupBody.safeParse({ groupKey: '', answer: { optionId: 'o1' } }).success).toBe(false);
  });
});

describe('addTransactionBody (MCP add_transaction)', () => {
  it('drops a source the client sends (the server forces manual)', () => {
    const parsed = addTransactionBody.parse({
      amount: { minor: 85_000, currency: 'LKR' },
      direction: 'out',
      description: 'Lunch',
      source: 'agent',
    });
    expect(parsed).not.toHaveProperty('source');
  });

  it('refuses zero and fractional amounts', () => {
    const base = { direction: 'out', description: 'Lunch' };
    expect(addTransactionBody.safeParse({ ...base, amount: { minor: 0, currency: 'LKR' } }).success).toBe(
      false,
    );
    expect(addTransactionBody.safeParse({ ...base, amount: { minor: 1.5, currency: 'LKR' } }).success).toBe(
      false,
    );
  });
});

describe('receiptBody', () => {
  it('takes JPEG, PNG and HEIC only', () => {
    for (const mimeType of ['image/jpeg', 'image/png', 'image/heic']) {
      expect(receiptBody.safeParse({ mimeType, contentBase64: 'AAAA' }).success).toBe(true);
    }
    for (const mimeType of ['image/webp', 'application/pdf', 'text/plain']) {
      expect(receiptBody.safeParse({ mimeType, contentBase64: 'AAAA' }).success).toBe(false);
    }
  });

  it('takes contentBase64, not MCP imageBase64', () => {
    expect(receiptBody.safeParse({ mimeType: 'image/jpeg', imageBase64: 'AAAA' }).success).toBe(false);
  });
});

describe('pushTokenBody', () => {
  it('takes a hex token of 64-200 characters and an environment', () => {
    expect(pushTokenBody.safeParse({ token: TOKEN, environment: 'production' }).success).toBe(true);
    expect(pushTokenBody.safeParse({ token: TOKEN.toUpperCase(), environment: 'development' }).success).toBe(
      true,
    );
    expect(pushTokenBody.safeParse({ token: TOKEN, environment: 'production', deviceId: ID }).success).toBe(
      true,
    );
  });

  it('refuses short, long and non-hex tokens, other environments and bad device ids', () => {
    expect(pushTokenBody.safeParse({ token: 'a'.repeat(63), environment: 'production' }).success).toBe(false);
    expect(pushTokenBody.safeParse({ token: 'a'.repeat(201), environment: 'production' }).success).toBe(
      false,
    );
    expect(pushTokenBody.safeParse({ token: `${'a'.repeat(63)}g`, environment: 'production' }).success).toBe(
      false,
    );
    expect(pushTokenBody.safeParse({ token: TOKEN, environment: 'sandbox' }).success).toBe(false);
    expect(pushTokenBody.safeParse({ token: TOKEN, environment: 'production', deviceId: 'x' }).success).toBe(
      false,
    );
  });

  it('normalises tokens to lower case and refuses malformed ones', () => {
    expect(normalizePushToken(TOKEN.toUpperCase())).toBe(TOKEN);
    expect(normalizePushToken('xyz')).toBeNull();
  });
});

describe('smsSenderBody (POST /v1/sms-senders)', () => {
  it('keeps the sender as typed (the use-case normalises it) and lower-cases the account id', () => {
    expect(smsSenderBody.parse({ sender: ' 077 123 4567 ', accountId: ID.toUpperCase() })).toStrictEqual({
      sender: ' 077 123 4567 ',
      accountId: ID,
    });
  });

  it('bounds the sender as typed, and refuses a missing field, a bad id or anything else', () => {
    const longest = 'S'.repeat(QUERY_LIMITS.smsSenderMaxChars);
    expect(smsSenderBody.safeParse({ sender: longest, accountId: ID }).success).toBe(true);
    const refused = [
      { sender: `${longest}S`, accountId: ID },
      { sender: 'SAMPLEBNK' },
      { accountId: ID },
      { sender: null, accountId: ID },
      { sender: 'SAMPLEBNK', accountId: 'not-a-uuid' },
      { sender: 'SAMPLEBNK', accountId: ID, kind: 'bank' },
    ];
    expect(refused.filter((b) => smsSenderBody.safeParse(b).success)).toStrictEqual([]);
  });
});

describe('web-parity bodies', () => {
  it('agentTokenBody: as the web (trimmed name, scope) plus an optional expiry in days', () => {
    expect(agentTokenBody.parse({ name: ' Claude ', scope: 'read' })).toStrictEqual({
      name: 'Claude',
      scope: 'read',
    });
    const accepted = [
      { name: 'x', scope: 'read_write', expiresInDays: null },
      { name: 'x', scope: 'read_write', expiresInDays: 365 },
    ];
    const refused = [
      { name: 'x', scope: 'read_write', expiresInDays: 366 },
      { name: 'x', scope: 'read', expiresInDays: 0 },
      { name: '   ', scope: 'read' },
      { name: 'x', scope: 'write' },
    ];
    expect(accepted.filter((b) => !agentTokenBody.safeParse(b).success)).toStrictEqual([]);
    expect(refused.filter((b) => agentTokenBody.safeParse(b).success)).toStrictEqual([]);
  });

  it('updateAccountBody: the use-case schema, with something to change', () => {
    expect(updateAccountBody.safeParse({ name: 'Daily card' }).success).toBe(true);
    expect(updateAccountBody.safeParse({}).success).toBe(false);
    expect(updateAccountBody.safeParse({ kind: 'cash' }).success).toBe(false);
  });

  it('voidBody: a reason of 1-200 characters', () => {
    expect(voidBody.parse({ reason: ' Duplicate ' })).toStrictEqual({ reason: 'Duplicate' });
    expect(voidBody.safeParse({ reason: ' ' }).success).toBe(false);
    expect(voidBody.safeParse({ reason: 'x'.repeat(201) }).success).toBe(false);
  });

  it('importsQuery: default 20, up to 100', () => {
    expect(importsQuery.parse({})).toStrictEqual({ limit: 20 });
    expect(importsQuery.safeParse({ limit: 100 }).success).toBe(true);
    expect(importsQuery.safeParse({ limit: 101 }).success).toBe(false);
  });

  it('auditQuery: default 50, paging by the last id seen', () => {
    expect(auditQuery.parse({})).toStrictEqual({ limit: 50 });
    expect(auditQuery.parse({ limit: 10, before: 99 })).toStrictEqual({ limit: 10, before: 99 });
    expect(auditQuery.safeParse({ before: 0 }).success).toBe(false);
    expect(auditQuery.safeParse({ limit: 201 }).success).toBe(false);
  });
});

describe('institutionViews', () => {
  it('lists every institution with its support derived from the parser registry', () => {
    const views = institutionViews();
    expect(views.map((v) => v.code)).toStrictEqual(INSTITUTIONS.map((i) => i.code));
    for (const view of views) expect(view.support).toBe(institutionSupport(view.code));
    expect(views.find((v) => v.code === 'combank')?.support).toBe('sms_and_statements');
  });

  it('answers exactly its contract fixture, which the iPhone tests decode', () => {
    expect(institutionsFixture.response.body).toStrictEqual({ institutions: institutionViews() });
  });

  it('sends every row the seven fields installed builds decode, support included (deprecated, D-130)', () => {
    const fields = ['code', 'name', 'shortCode', 'kind', 'aliases', 'logo', 'support'];
    const off = institutionViews().filter((v) => JSON.stringify(Object.keys(v)) !== JSON.stringify(fields));
    expect(off.map((v) => v.code)).toStrictEqual([]);
  });

  it('adds smsSenders only to a row that lists some, after the seven fields: additive, today a no-op', () => {
    const row: Institution = {
      code: 'samplebank',
      name: 'Sample Bank',
      shortCode: 'SMP',
      kind: 'bank',
      aliases: [],
      logo: null,
    };
    expect(Object.keys(institutionView({ ...row, smsSenders: ['SAMPLEBNK'] }))).toStrictEqual([
      'code',
      'name',
      'shortCode',
      'kind',
      'aliases',
      'logo',
      'support',
      'smsSenders',
    ]);
    expect(institutionView({ ...row, smsSenders: [] })).not.toHaveProperty('smsSenders');
  });

  it('keeps the 29 banks and 3 wallets installed builds know first, then only adds card networks', () => {
    const kinds = institutionViews().map((v) => v.kind);
    expect(kinds.slice(0, 29)).toStrictEqual(Array.from({ length: 29 }, () => 'bank'));
    expect(kinds.slice(29, 32)).toStrictEqual(['wallet', 'wallet', 'wallet']);
    expect(new Set(kinds.slice(32))).toStrictEqual(new Set(['card']));
  });
});
