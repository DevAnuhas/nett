/** Replays the iPhone's AI routes through the real handler and a synthetic model. */
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { review } from '@nett/server';
import { anotherBill } from '../../../server/test/db/ai/proposal-kit.ts';
import { asUser, createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApiWithScriptedAi, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { seedAiUser } from './seed.ts';

const proposalKey = z.object({ proposalId: z.uuid(), version: z.number().int().positive() });
const explanation = proposalKey.extend({
  understood: z.literal(true),
  preview: z.array(z.unknown()),
  followUp: z.object({ kind: z.string() }).nullable(),
});
const confirmation = z.object({ undo: proposalKey });
const memoryFact = z.object({ id: z.uuid(), fact: z.string() });
const words = { text: 'Two Sample Hosting shares already paid by transfer, another paid in cash.' };

function ok<T extends z.ZodType>(reply: Reply, schema: T): z.output<T> {
  if (reply.status !== 200) throw new Error(`Expected 200, received ${reply.status}`);
  return schema.parse(reply.body);
}

async function explain(api: Api, user: TestUser, questionId: string) {
  return ok(
    await api.call(user, 'POST', `/v1/questions/${questionId}/explain`, { body: words }),
    explanation,
  );
}

describe('app AI routes with a synthetic model', () => {
  const users: TestUser[] = [];
  afterAll(async () => deleteTestUsers(...users));

  async function user(label: string): Promise<TestUser> {
    const created = await createTestUser(label);
    users.push(created);
    return created;
  }

  it('answers the displayed version, refuses stale Answer before inference and undoes the confirmed version', async () => {
    const owner = await user('app-ai-proposal');
    const { world, start, ports, requests } = await seedAiUser(owner, { followUp: true });
    const api = await appApiWithScriptedAi({ ai: ports, now: tickingClock(start) });
    const first = await explain(api, owner, world.billQuestion);
    expect(first.followUp).toMatchObject({ kind: 'unclear' });
    const path = `/v1/proposals/${first.proposalId}`;
    const second = ok(
      await api.call(owner, 'POST', `${path}/answer`, {
        body: { text: 'The cash share is correct.', version: first.version },
      }),
      explanation,
    );
    expect([second.proposalId, second.version]).toStrictEqual([first.proposalId, first.version + 1]);

    const staleAnswer = await api.call(owner, 'POST', `${path}/answer`, {
      body: { text: 'These follow-up words belong to the first preview.', version: first.version },
    });
    const movedOn = { status: 409, body: { error: { code: 'conflict', refusal: 'moved_on' } } };
    expect(requests).toHaveLength(2);
    const staleConfirm = await api.call(owner, 'POST', `${path}/confirm`, {
      body: { version: first.version },
    });
    expect([staleAnswer, staleConfirm]).toMatchObject([movedOn, movedOn]);
    const { undo } = ok(
      await api.call(owner, 'POST', `${path}/confirm`, { body: { version: second.version } }),
      confirmation,
    );
    const undone = await api.call(owner, 'POST', `${path}/undo`, { body: { version: undo.version } });
    expect(undone).toMatchObject({ status: 200, body: { proposalId: first.proposalId, undone: true } });
  });

  it('still accepts a versionless Answer and keeps Explain text-only', async () => {
    const owner = await user('app-ai-legacy-answer');
    const { world, start, ports, requests } = await seedAiUser(owner, { followUp: true });
    const api = await appApiWithScriptedAi({ ai: ports, now: tickingClock(start) });
    const invalid = await api.call(owner, 'POST', `/v1/questions/${world.billQuestion}/explain`, {
      body: { ...words, version: 1 },
    });
    expect(invalid.status).toBe(400);
    expect(requests).toHaveLength(0);
    const first = await explain(api, owner, world.billQuestion);
    const second = ok(
      await api.call(owner, 'POST', `/v1/proposals/${first.proposalId}/answer`, {
        body: { text: 'The cash share is correct.' },
      }),
      explanation,
    );
    expect(second.version).toBe(first.version + 1);
  });

  it('remembers a confirmed split and only exposes it to its owner', async () => {
    const owner = await user('app-ai-memory');
    const other = await user('app-ai-other');
    const { world, start, ports } = await seedAiUser(owner);
    const api = await appApiWithScriptedAi({ ai: ports, now: tickingClock(start) });
    const { proposalId, version } = await explain(api, owner, world.billQuestion);
    const path = `/v1/proposals/${proposalId}`;
    ok(await api.call(owner, 'POST', `${path}/confirm`, { body: { version } }), confirmation);

    const remembered = await api.call(owner, 'POST', `${path}/remember`);
    const { id } = ok(remembered, memoryFact);
    const next = await asUser(owner, async (ctx) => anotherBill(ctx), { now: api.clock() });
    const sharedCard = await asUser(owner, async (ctx) => review.getQuestion(ctx, next.question), {
      now: api.clock(),
    });
    expect({ saved: remembered.body, shared: sharedCard.proposal }).toMatchObject({
      saved: { replaced: null, source: { proposalId } },
      shared: { factId: id },
    });
    const card = await api.call(owner, 'GET', `/v1/questions/${next.question}`);
    const fields = z.record(z.string(), z.unknown()).parse(card.body);
    const aiKeys = ['provenance', 'preselectedOptionId', 'proposal'].filter((key) =>
      Object.hasOwn(fields, key),
    );
    expect({ status: card.status, id: fields.id, aiKeys }).toStrictEqual({
      status: 200,
      id: next.question,
      aiKeys: [],
    });

    const list = await api.call(owner, 'GET', '/v1/memory');
    expect(list).toMatchObject({ status: 200, body: { facts: [{ id }] } });
    const otherList = await api.call(other, 'GET', '/v1/memory');
    expect(otherList.body).toStrictEqual({ facts: [] });
    const denied = await api.call(other, 'PATCH', `/v1/memory/${id}`, { body: { fact: 'Other words' } });
    expect(denied.status).toBe(404);
  });

  it('keeps memory edits and idempotent deletion scoped to the owner', async () => {
    const owner = await user('app-ai-edit');
    const other = await user('app-ai-other');
    const { world, start, ports } = await seedAiUser(owner);
    const api = await appApiWithScriptedAi({ ai: ports, now: tickingClock(start) });
    const { proposalId, version } = await explain(api, owner, world.billQuestion);
    const path = `/v1/proposals/${proposalId}`;
    ok(await api.call(owner, 'POST', `${path}/confirm`, { body: { version } }), confirmation);
    const { id } = ok(await api.call(owner, 'POST', `${path}/remember`), memoryFact);

    const memory = `/v1/memory/${id}`;
    const otherDelete = await api.call(other, 'DELETE', memory);
    const edited = await api.call(owner, 'PATCH', memory, { body: { fact: 'Shared hosting', split: null } });
    const deleted = await api.call(owner, 'DELETE', memory);
    const again = await api.call(owner, 'DELETE', memory);
    expect([otherDelete.status, deleted.status, again.status]).toStrictEqual([204, 204, 204]);
    expect(edited).toMatchObject({ status: 200, body: { id, fact: 'Shared hosting', split: null } });
  });
});
