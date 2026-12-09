import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BankFeedBatch, BankFeedRow } from '@nett/server/bank-feed-input.ts';
import { applyBankFeed, previewBankFeed } from '@nett/server/bank-feed.ts';
import { access, entries, imports, ingest, one, workspace as workspaceUseCases } from '@nett/server';
import { swapParsersForTests } from '@nett/server/engine/parsers.ts';
import { statementFile, testBank } from '../../../server/test/db/engine/testbank.ts';
import { createBank } from '../../../server/test/db/engine/helpers.ts';
import { createNettMcpHandler } from '../../src/server.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { call, RESOURCE } from './mcp-kit.ts';

const NOW = new Date('2026-12-09T12:00:00Z');
const ACCOUNT = '8000012301';

function booked(overrides: Partial<BankFeedRow> = {}): BankFeedRow {
  return {
    occurrenceId: crypto.randomUUID(),
    eventId: crypto.randomUUID(),
    state: 'booked',
    amount: { minor: -1201, currency: 'LKR' },
    purchaseDate: '2026-12-03',
    bookingDate: '2026-12-04',
    description: 'Sample kiosk',
    ...overrides,
  };
}

describe('bank feed through the real MCP and Postgres boundaries', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function workspace() {
    const user = await createTestUser('feed');
    users.push(user);
    const bankId = await createBank(user, {
      name: 'Sample bank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    const [read, write] = await asUser(user, async (ctx) => [
      await access.createAgentToken(ctx, { name: 'Read sample', scope: 'read' }),
      await access.createAgentToken(ctx, { name: 'Write sample', scope: 'read_write' }),
    ]);
    const handler = createNettMcpHandler({
      sql: testSql(),
      resourceUrl: RESOURCE,
      authorizationServer: null,
      oauth: null,
      now: () => NOW,
    });
    const batch: BankFeedBatch = {
      accountId: bankId,
      batchId: crypto.randomUUID(),
      sourceId: crypto.randomUUID(),
      captureId: crypto.randomUUID(),
      coverage: { from: '2026-12-01', to: '2026-12-08' },
      rows: [
        { occurrenceId: crypto.randomUUID(), state: 'pending', amount: { minor: -1201, currency: 'LKR' } },
      ],
    };
    return { user, bankId, read: read.token, write: write.token, writeId: write.item.id, handler, batch };
  }

  type World = Awaited<ReturnType<typeof workspace>>;

  async function anchor(world: World) {
    const bytes = statementFile({
      account: ACCOUNT,
      opening: 100_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE MART', amount: -1500 }],
    });
    const result = await asUser(
      world.user,
      async (ctx) =>
        imports.importStatement(ctx, { fileName: 'sample.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    if (result.status !== 'reconciled' || result.importId === null) {
      throw new Error('Synthetic anchor did not reconcile');
    }
    return result.importId;
  }

  async function preview(world: World, batch: BankFeedBatch, token = world.write) {
    const result = await call(world.handler, token, 'preview_bank_feed', batch);
    if (result.isError || typeof result.structured.previewFingerprint !== 'string') {
      throw new TypeError(result.text);
    }
    return { batch, previewFingerprint: result.structured.previewFingerprint, proposal: result.structured };
  }

  async function apply(world: World, input: { batch: BankFeedBatch; previewFingerprint: string }) {
    return call(world.handler, world.write, 'apply_bank_feed', {
      batch: input.batch,
      previewFingerprint: input.previewFingerprint,
    });
  }

  async function status(world: World, batchId: string) {
    return call(world.handler, world.read, 'get_bank_feed_status', { batchId });
  }

  async function manual(world: World, description: string) {
    return asUser(
      world.user,
      async (ctx) =>
        entries.addTransaction(ctx, {
          accountId: world.bankId,
          description,
          amount: { minor: 1201, currency: 'LKR' },
          direction: 'out',
          date: '2026-12-03',
        }),
      { now: NOW },
    );
  }

  it('previews authorizations without mutating even the audit log', async () => {
    const world = await workspace();
    const counts = async () => testSql()`select
      (select count(*)::int from nett.audit_log where owner_id = ${world.user.userId}) as audits,
      (select last_used_at from nett.agent_tokens where id = ${world.writeId}) as last_used,
      (select count(*)::int from nett.transactions where owner_id = ${world.user.userId}) as transactions,
      (select count(*)::int from nett.bank_feed_batches where owner_id = ${world.user.userId}) as batches`;
    const before = await counts();
    const view = await call(world.handler, world.write, 'preview_bank_feed', world.batch);
    expect(view).toMatchObject({
      isError: false,
      structured: {
        status: 'preview',
        rows: [{ action: 'hold', reason: 'pending', amount: { minor: -1201, currency: 'LKR' } }],
      },
    });
    const tooLarge = await call(world.handler, world.write, 'preview_bank_feed', {
      ...world.batch,
      padding: 'x'.repeat(96 * 1024),
    });
    expect(tooLarge.text).toContain('96 KiB');
    await expect(counts()).resolves.toStrictEqual(before);
    const empty = await call(world.handler, world.read, 'get_bank_feed_status', {
      batchId: world.batch.batchId,
    });
    expect(empty.structured).toMatchObject({ status: 'not_recorded' });
    const refused = await call(world.handler, world.read, 'apply_bank_feed', {
      batch: world.batch,
      previewFingerprint: view.structured.previewFingerprint,
    });
    expect(refused.text).toContain('permission_denied');
  });

  it('keeps a legacy preview batch with a replacement character read-only', async () => {
    const world = await workspace();
    const args = { ...world.batch, rows: [booked({ description: '?' })] };
    const bytes = new TextEncoder().encode(
      JSON.stringify([
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'preview_bank_feed', arguments: args },
        },
      ]),
    );
    bytes[bytes.indexOf(63)] = 255;
    const response = await world.handler(
      new Request(RESOURCE, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${world.write}`,
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': '2025-06-18',
        },
        body: bytes,
      }),
    );
    await expect(response.text()).resolves.toContain('"status":"preview"');
    await expect(
      testSql()`select last_used_at from nett.agent_tokens where id = ${world.writeId}`,
    ).resolves.toMatchObject([{ last_used_at: null }]);
  });

  it('retains two identical booked occurrences and returns the same receipt on a concurrent reordered retry', async () => {
    const world = await workspace();
    const before = await anchor(world);
    const batch = { ...world.batch, statementAnchorId: before, rows: [booked(), booked()] };
    const proposed = await preview(world, batch);
    const [applied, retry] = await Promise.all([
      apply(world, proposed),
      apply(world, { ...proposed, batch: { ...batch, rows: batch.rows.toReversed() } }),
    ]);
    expect([applied.isError, retry.isError, retry.structured]).toStrictEqual([
      false,
      false,
      applied.structured,
    ]);
    const receipt = await status(world, batch.batchId);
    expect(receipt.structured).toStrictEqual(applied.structured);
    expect(applied.structured.rows).toMatchObject(
      batch.rows
        .toSorted((a, b) => a.occurrenceId.localeCompare(b.occurrenceId))
        .map((row) => ({
          occurrenceId: row.occurrenceId,
          action: 'hold',
          reason: 'statement_reconciliation_required',
          amount: row.amount,
        })),
    );
    const receipts = await asUser(
      world.user,
      async (ctx) => ctx.tx`select
      (select count(*)::int from nett.transactions where source='agent') estimates,
      (select count(*)::int from nett.bank_feed_events) event_links,
      (select count(*)::int from nett.bank_feed_batches) batches,
      (select count(*)::int from nett.notifications) notices,
      (select as_of from nett.latest_checkpoints where account_id=${world.bankId}) verified`,
    );
    expect(receipts[0]).toMatchObject({
      estimates: 0,
      event_links: 0,
      batches: 1,
      notices: 0,
      verified: '2026-11-30',
    });
  });

  it('observes the same event in a changed overlapping capture and conflicts on a changed old attempt', async () => {
    const world = await workspace();
    const outsider = await workspace();
    const match = await manual(world, 'Sample kiosk');
    const batch = { ...world.batch, rows: [booked({ matchTransactionId: match.id })] };
    const proposed = await preview(world, batch);
    const applied = await apply(world, proposed);
    const [row] = batch.rows;
    const next = {
      ...batch,
      batchId: crypto.randomUUID(),
      captureId: crypto.randomUUID(),
      rows: [booked({ ...row, occurrenceId: crypto.randomUUID(), description: 'Sample kiosk label' })],
    };
    const revised = await preview(world, next);
    const observed = await apply(world, revised);
    expect([applied.isError, observed.isError, observed.structured]).toMatchObject([
      false,
      false,
      { status: 'applied', rows: [{ action: 'observe' }] },
    ]);
    expect(observed.structured.captureHash).not.toBe(applied.structured.captureHash);
    await expect(status(outsider, batch.batchId)).resolves.toMatchObject({
      structured: { status: 'not_recorded', batchId: batch.batchId },
    });
    const conflict = await apply(world, { ...proposed, batch: { ...batch, rows: next.rows } });
    expect(conflict.text).toContain('conflict');
    await expect(
      asUser(world.user, async (ctx) => ctx.tx`select count(*)::int n from nett.bank_feed_events`),
    ).resolves.toMatchObject([{ n: 1 }]);
  });

  it('rejects another grant and a stale ledger, leaving the original batch unavailable to another owner', async () => {
    const world = await workspace();
    const outsider = await workspace();
    const batch = { ...world.batch, statementAnchorId: await anchor(world), rows: [booked()] };
    const proposal = await preview(world, batch);
    const otherGrant = await asUser(world.user, async (ctx) =>
      access.createAgentToken(ctx, { name: 'Alternative', scope: 'read_write' }),
    );
    const viaGrant = await call(world.handler, otherGrant.token, 'apply_bank_feed', {
      batch,
      previewFingerprint: proposal.previewFingerprint,
    });
    expect(viaGrant.text).toContain('conflict');
    await manual(world, 'Manual kiosk');
    const stale = await apply(world, proposal);
    const privateStatus = await status(outsider, batch.batchId);
    expect(stale.text).toContain('conflict');
    expect(privateStatus.structured).toMatchObject({ status: 'not_recorded' });
    const privatePreview = await call(outsider.handler, outsider.write, 'preview_bank_feed', batch);
    expect(privatePreview.text).toContain('not_found');
    const missing = await status(world, batch.batchId);
    expect(missing.structured).toMatchObject({ status: 'not_recorded' });
  });

  it('rolls back a source, event link and receipt together on a failed transaction', async () => {
    const world = await workspace();
    const match = await manual(world, 'Sample kiosk');
    const batch = { ...world.batch, rows: [booked({ matchTransactionId: match.id })] };
    const input = await preview(world, batch);
    await expect(
      asUser(
        world.user,
        async (ctx) => {
          await applyBankFeed(ctx, input);
          throw new Error('simulate commit refusal');
        },
        { actor: { type: 'agent_token', scope: 'read_write', id: world.writeId }, now: NOW },
      ),
    ).rejects.toThrow('simulate commit refusal');
    const missing = await status(world, batch.batchId);
    expect(missing.structured).toMatchObject({ status: 'not_recorded' });
    await expect(
      asUser(
        world.user,
        async (ctx) => ctx.tx`select
      (select count(*)::int from nett.transactions where source='agent') estimates,
      (select count(*)::int from nett.bank_feed_sources) sources,
      (select count(*)::int from nett.bank_feed_events) events`,
      ),
    ).resolves.toMatchObject([{ estimates: 0, sources: 0, events: 0 }]);
    const recovered = await apply(world, input);
    expect(recovered.isError).toBe(false);
  });

  it('links a verified statement occurrence without changing statement facts or checkpoints', async () => {
    const world = await workspace();
    const statementAnchorId = await anchor(world);
    async function existing() {
      return asUser(
        world.user,
        async (ctx) => ctx.tx<{ id: string; state: string; source: string; cleared_on: string }[]>`
        select t.id, t.state, t.source, l.cleared_on from nett.transactions t join nett.ledger_lines l on l.transaction_id=t.id
        where l.account_id=${world.bankId} and l.statement_row_id is not null`,
      );
    }
    const original = await existing();
    const row = one(original, 'synthetic statement row');
    const batch = {
      ...world.batch,
      statementAnchorId,
      coverage: { from: '2026-11-10', to: '2026-11-21' },
      rows: [
        booked({
          eventId: undefined,
          purchaseDate: undefined,
          bookingDate: '2026-11-18',
          amount: { minor: -1500, currency: 'LKR' },
          matchTransactionId: row.id,
        }),
      ],
    };
    const result = await apply(world, await preview(world, batch));
    expect(result).toMatchObject({
      isError: false,
      structured: { verifiedAsOf: '2026-11-30', rows: [{ action: 'link', transactionId: row.id }] },
    });
    await expect(existing()).resolves.toStrictEqual(original);
  });

  it('holds multiple same-value estimates and keeps an observation missing from this feed', async () => {
    const world = await workspace();
    const first = await manual(world, 'Sample A');
    const second = await manual(world, 'Sample B');
    const input = { ...world.batch, rows: [booked({ matchTransactionId: first.id })] };
    const result = await apply(world, await preview(world, input));
    expect(result).toMatchObject({
      isError: false,
      structured: {
        rows: [
          { action: 'hold', reason: 'ambiguous_candidates', candidates: [first.id, second.id].toSorted() },
        ],
      },
    });
    const queue = await call(world.handler, world.read, 'get_review_queue', { includeBankFeed: true });
    expect(queue.structured).toMatchObject({
      bankFeedHolds: [{ batchId: input.batchId, held: [{ reason: 'ambiguous_candidates' }] }],
    });
    await expect(
      asUser(world.user, async (ctx) => ctx.tx`select id, state from nett.transactions order by id`),
    ).resolves.toMatchObject([first.id, second.id].toSorted().map((id) => ({ id, state: 'estimated' })));
  });

  it('requires a fresh OAuth preview after same-scope renewal and after revocation', async () => {
    const world = await workspace();
    const clientId = crypto.randomUUID();
    const consent = { clientId, clientName: 'Sample Agent', scope: 'read_write' as const };
    const actor = { type: 'oauth' as const, id: clientId, scope: 'read_write' as const };
    const grant = await asUser(world.user, async (ctx) => access.upsertOAuthGrant(ctx, consent));
    const propose = async () =>
      asUser(world.user, async (ctx) => previewBankFeed(ctx, world.batch), { actor, now: NOW });
    const first = await propose();
    const applyAsClient = async (previewFingerprint: string) =>
      asUser(world.user, async (ctx) => applyBankFeed(ctx, { batch: world.batch, previewFingerprint }), {
        actor,
        now: NOW,
      });
    await asUser(world.user, async (ctx) => access.upsertOAuthGrant(ctx, consent));
    await expect(applyAsClient(first.previewFingerprint)).rejects.toMatchObject({ code: 'conflict' });
    const renewed = await propose();
    await asUser(world.user, async (ctx) => access.revokeOAuthGrant(ctx, grant.id));
    await asUser(world.user, async (ctx) => access.upsertOAuthGrant(ctx, consent));
    await expect(applyAsClient(renewed.previewFingerprint)).rejects.toMatchObject({ code: 'conflict' });
    const current = await propose();
    await expect(applyAsClient(current.previewFingerprint)).resolves.toMatchObject({ status: 'applied' });
  });

  it('keeps repeated held rows available for a genuine statement to post and verify', async () => {
    const world = await workspace();
    const anchorId = await anchor(world);
    const batch = { ...world.batch, statementAnchorId: anchorId, rows: [booked(), booked()] };
    const held = await apply(world, await preview(world, batch));
    expect(held.structured).toMatchObject({
      verifiedAsOf: '2026-11-30',
      rows: [{ action: 'hold' }, { action: 'hold' }],
    });
    const bytes = statementFile({
      account: ACCOUNT,
      opening: 98_500,
      period: ['2026-12-01', '2026-12-08'],
      rows: [
        { date: '2026-12-04', desc: 'PURCHASE SAMPLE KIOSK', amount: -1201 },
        { date: '2026-12-04', desc: 'PURCHASE SAMPLE KIOSK', amount: -1201 },
      ],
    });
    await expect(
      asUser(
        world.user,
        async (ctx) =>
          imports.importStatement(ctx, {
            fileName: 'sample-follow-up.txt',
            bytes,
            mimeType: 'text/plain',
            via: 'test',
          }),
        { now: NOW },
      ),
    ).resolves.toMatchObject({ status: 'reconciled' });
    const verified = await asUser(
      world.user,
      async (ctx) => ctx.tx`select
      (select count(*)::int from nett.ledger_lines where account_id=${world.bankId}
        and statement_row_id is not null and cleared_on='2026-12-04') posted,
      (select as_of from nett.latest_checkpoints where account_id=${world.bankId}) verified`,
    );
    expect(verified[0]).toStrictEqual({ posted: 2, verified: '2026-12-08' });
    await expect(status(world, batch.batchId)).resolves.toMatchObject({ structured: held.structured });
  });

  it('looks up relevant events even when the source has a long history', async () => {
    const world = await workspace();
    const match = await manual(world, 'Sample kiosk');
    const observation = booked({ matchTransactionId: match.id });
    const initial = { ...world.batch, rows: [observation] };
    await expect(apply(world, await preview(world, initial))).resolves.toMatchObject({
      structured: { rows: [{ action: 'link', transactionId: match.id }] },
    });
    await asUser(
      world.user,
      async (ctx) => ctx.tx`
      insert into nett.bank_feed_events (source_id, event_key, facts)
      select ${initial.sourceId}, 'event:' || gen_random_uuid()::text, '[1200,"LKR",null,null]'
      from generate_series(1, 2001)`,
    );
    const next = {
      ...initial,
      batchId: crypto.randomUUID(),
      captureId: crypto.randomUUID(),
      rows: [{ ...observation, occurrenceId: crypto.randomUUID() }],
    };
    await expect(apply(world, await preview(world, next))).resolves.toMatchObject({
      structured: { rows: [{ action: 'observe', transactionId: match.id }] },
    });
  });

  it('removes feed lineage on Start over without adding keys to the legacy reset result', async () => {
    const world = await workspace();
    const match = await manual(world, 'Sample kiosk');
    const batch = { ...world.batch, rows: [booked({ matchTransactionId: match.id })] };
    await expect(apply(world, await preview(world, batch))).resolves.toMatchObject({ isError: false });
    const reset = await asUser(
      world.user,
      async (ctx) => workspaceUseCases.resetWorkspace(ctx, { trackFrom: '2026-11-01' }),
      { now: NOW },
    );
    expect(Object.keys(reset.deleted).filter((key) => key.startsWith('bank_feed_'))).toStrictEqual([]);
    await expect(status(world, batch.batchId)).resolves.toMatchObject({
      structured: { status: 'not_recorded' },
    });
    await expect(
      asUser(
        world.user,
        async (ctx) => ctx.tx`select
      (select count(*)::int from nett.bank_feed_sources) as source_count,
      (select count(*)::int from nett.bank_feed_events) as event_count`,
      ),
    ).resolves.toMatchObject([{ source_count: 0, event_count: 0 }]);
  });

  async function ingestSample(world: World, type: 'credit' | 'purchase') {
    return asUser(
      world.user,
      async (ctx) =>
        ingest.ingestSms(ctx, {
          text: `type=${type};acct=2301;amount=12.01;ccy=LKR;merchant=SAMPLE KIOSK`,
          sender: 'TESTBANK',
          receivedAt: '2026-12-03T09:00:00Z',
          via: 'test',
        }),
      { now: NOW },
    );
  }

  async function observedMovements(world: World) {
    return asUser(
      world.user,
      async (ctx) => ctx.tx`select t.source, l.amount_minor
      from nett.transactions t join nett.ledger_lines l on t.id = l.transaction_id
      where l.account_id = ${world.bankId}`,
    );
  }

  it('allows a delayed credit SMS to post exactly once after feed apply', async () => {
    const world = await workspace();
    const batch = { ...world.batch, rows: [booked({ amount: { minor: 1201, currency: 'LKR' } })] };
    await expect(apply(world, await preview(world, batch))).resolves.toMatchObject({
      structured: { rows: [{ action: 'hold' }] },
    });
    const message = await ingestSample(world, 'credit');
    expect(message.detail?.transactionId).toBeTypeOf('string');
    await expect(observedMovements(world)).resolves.toMatchObject([{ source: 'sms', amount_minor: 1201 }]);
  });

  it('does not double-post while a purchase SMS and feed apply race', async () => {
    const world = await workspace();
    const input = await preview(world, { ...world.batch, rows: [booked()] });
    const [receipt, message] = await Promise.all([apply(world, input), ingestSample(world, 'purchase')]);
    expect(receipt.text).toMatch(/"status":"applied"|^Error \(conflict\)/u);
    expect(message.detail?.transactionId).toStrictEqual(expect.any(String));
    await expect(observedMovements(world)).resolves.toMatchObject([{ source: 'sms', amount_minor: -1201 }]);
  });
});
