// oxlint-disable import/max-dependencies -- the kit gathers what every learned-SMS test needs, so the tests stay small
/**
 * What the learned-SMS DB tests build on (docs/learned-formats.md §8.2, D-131): a bank account with
 * a bound sender, a scripted model that answers with a recorded synthetic wording and notes every
 * request, and the seams of learn-kit.ts. Synthetic data only.
 */
import type { SmsTemplateOutput } from '@nett/core/formats/sms.ts';
import { sha256Hex } from '@nett/core/reconcile/index.ts';
import type { AiPorts } from '../../../src/contracts-ai-model.ts';
import type { IngestSmsResult } from '../../../src/contracts.ts';
import type { SmsTemplateRequest } from '../../../src/contracts-formats.ts';
import { FORMAT_SETTINGS } from '../../../src/formats/config.ts';
import { learnSmsFormat } from '../../../src/formats/learn-sms.ts';
import type { LearnSmsResult } from '../../../src/formats/learn-sms.ts';
import type { LearnDeps } from '../../../src/formats/learn-common.ts';
import { bindSmsSender } from '../../../src/formats/senders.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { asUser, createTestUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank } from '../engine/helpers.ts';

export const SMS_NOW = new Date('2026-11-16T10:00:00+05:30');

export interface ScriptedSms {
  ports: AiPorts;
  requests: SmsTemplateRequest[];
  steps: string[];
}

export function scriptedSms(answer: SmsTemplateOutput, steps: string[] = []): ScriptedSms {
  const requests: SmsTemplateRequest[] = [];
  return {
    requests,
    steps,
    ports: {
      model: {
        decideCategory: async () => {
          throw new Error('SMS learning never calls the category model');
        },
        readExplanation: async () => {
          throw new Error('SMS learning never calls the explanation model');
        },
      },
      formats: {
        learnStatementLayout: async () => {
          throw new Error('SMS learning never calls the statement model');
        },
        learnSmsTemplate: async (request) => {
          steps.push('call');
          requests.push(request);
          return {
            value: answer,
            usage: { model: FORMAT_SETTINGS.model, inputTokens: 300, outputTokens: 120, latencyMs: 5 },
          };
        },
      },
    },
  };
}

/** A user with a Sample Bank account (card ending 4321) whose SMS sender they bound. */
export async function boundUser(label: string, users: TestUser[]): Promise<{ user: TestUser; bank: string }> {
  const user = await createTestUser(label);
  users.push(user);
  const bank = await createBank(user, {
    name: 'Sample savings',
    bankCode: 'samplebank',
    aliases: [{ kind: 'card_last4', value: '4321' }],
  });
  await asUser(user, async (ctx) => bindSmsSender(ctx, { sender: 'SAMPLEBNK', accountId: bank }));
  return { user, bank };
}

export async function sms(
  user: TestUser,
  text: string,
  receivedAt: string,
  sender = 'SAMPLEBNK',
): Promise<IngestSmsResult> {
  return asUser(user, async (ctx) => ingestSms(ctx, { text, sender, receivedAt, via: 'test' }), {
    now: SMS_NOW,
  });
}

export async function learnSms(
  user: TestUser,
  originalId: string,
  run: { ports: AiPorts; deps: LearnDeps; now?: Date },
): Promise<LearnSmsResult> {
  return learnSmsFormat(
    testSql(),
    { actor: { type: 'web', userId: user.userId }, audit: { action: 'web.learn_sms_format' } },
    run.ports,
    { originalId, now: run.now ?? SMS_NOW, deps: run.deps },
  );
}

export async function smsCounts(
  user: TestUser,
): Promise<{ originals: number; transactions: number; active: number; rejected: number; calls: number }> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<
      { originals: number; transactions: number; active: number; rejected: number; calls: number }[]
    >`
      select (select count(*)::int from nett.originals where kind = 'sms') as originals,
             (select count(*)::int from nett.transactions) as transactions,
             (select count(*)::int from nett.learned_formats where kind = 'sms' and status = 'active') as active,
             (select count(*)::int from nett.learned_formats where kind = 'sms' and status = 'rejected') as rejected,
             (select count(*)::int from nett.ai_calls where kind = 'sms_format') as calls`;
    if (row === undefined) throw new Error('no counts');
    return row;
  });
}

/** The id of a stored message (the ingest result's original). */
export function originalOf(result: IngestSmsResult): string {
  const id = result.detail?.originalId;
  if (id === undefined) throw new Error(`no original: ${JSON.stringify(result)}`);
  return id;
}

/** The account a stored message was filed on (its parse record). */
export async function accountOfSms(user: TestUser, originalId: string): Promise<string | null> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ account_id: string | null }[]>`
      select parse->>'accountId' as account_id from nett.originals where id = ${originalId}`;
    return row?.account_id ?? null;
  });
}

/** The sender a message was stored under. */
export async function senderOfSms(user: TestUser, originalId: string): Promise<string | null> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ sender: string | null }[]>`
      select sender from nett.originals where id = ${originalId}`;
    return row?.sender ?? null;
  });
}

/** The kinds of the person's AI calls, oldest first. */
export async function callKinds(user: TestUser): Promise<string[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ kind: string }[]>`select kind from nett.ai_calls order by started_at`;
    return rows.map((r) => r.kind);
  });
}

/**
 * A stored message Nett could not read, as a sender's text sits before anyone learns its wording:
 * a bound sender's (SAMPLEBNK) unless `sender` says whose (D-132).
 */
export async function storedSms(
  user: TestUser,
  text: string,
  receivedAt: string,
  sender = 'SAMPLEBNK',
): Promise<string> {
  const fingerprint = await sha256Hex(`stored:${sender}:${text}:${receivedAt}`);
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, sender, body, received_at, via, status)
      values ('sms', ${fingerprint}, ${sender}, ${text}, ${receivedAt}, 'test', 'ignored')
      returning id`;
    if (row === undefined) throw new Error('not stored');
    return row.id;
  });
}

/** The prompt versions of the person's AI calls, oldest first. */
export async function callVersions(user: TestUser): Promise<string[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ prompt_version: string }[]>`
      select prompt_version from nett.ai_calls order by started_at`;
    return rows.map((r) => r.prompt_version);
  });
}

/** A plug-in that claims a sender (TESTBANK), swapped in for a test and restored after. */
export { registeredParsers, swapParsersForTests } from '../../../src/engine/parsers.ts';
export { testBank } from '../engine/testbank.ts';
