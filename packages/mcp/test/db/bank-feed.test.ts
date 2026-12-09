import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyBankFeed, previewBankFeed } from '@nett/server/bank-feed.ts';
import { access, imports, one, workspace as workspaceUseCases } from '@nett/server';
import { swapParsersForTests } from '@nett/server/engine/parsers.ts';
import { statementFile, testBank } from '../../../server/test/db/engine/testbank.ts';
import { asUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { ACCOUNT, booked, feedKit, newOccurrence, nextCapture, NOW } from './feed-kit.ts';
import { call, RESOURCE } from './mcp-kit.ts';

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

  const {
    workspace,
    anchor,
    preview,
    apply,
    status,
    manual,
    ingestSms,
    ingestSample,
    observedMovements,
    followUpStatement,
  } = feedKit(users);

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
          action: 'create',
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
      estimates: 2,
      event_links: 2,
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

  it('clears each repeated feed posting through the genuine statement', async () => {
    const world = await workspace();
    const anchorId = await anchor(world);
    const batch = { ...world.batch, statementAnchorId: anchorId, rows: [booked(), booked()] };
    const held = await apply(world, await preview(world, batch));
    expect(held.structured).toMatchObject({
      verifiedAsOf: '2026-11-30',
      rows: [{ action: 'create' }, { action: 'create' }],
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
    ).resolves.toMatchObject({ status: 'reconciled', summary: { matchedEstimates: 2, created: 0 } });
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

  it('allows one posting from concurrent overlapping captures of the same event', async () => {
    const world = await workspace();
    const row = booked();
    const batch = { ...world.batch, rows: [row] };
    const overlap = {
      ...batch,
      batchId: crypto.randomUUID(),
      captureId: crypto.randomUUID(),
      rows: [{ ...row, occurrenceId: crypto.randomUUID() }],
    };
    const [first, second] = await Promise.all([preview(world, batch), preview(world, overlap)]);
    const outcomes = await Promise.all([apply(world, first), apply(world, second)]);
    expect(outcomes.filter((outcome) => outcome.isError)).toHaveLength(1);
    const missed = one(
      [first, second].filter((_, i) => outcomes[i]?.isError === true),
      'stale capture',
    );
    await expect(apply(world, await preview(world, missed.batch))).resolves.toMatchObject({
      structured: { rows: [{ action: 'observe' }] },
    });
    await expect(observedMovements(world)).resolves.toMatchObject([{ source: 'agent', amount_minor: -1201 }]);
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

  it('allows a delayed credit SMS to post exactly once after feed apply', async () => {
    const world = await workspace();
    const batch = {
      ...world.batch,
      rows: [
        booked({
          amount: { minor: 1201, currency: 'LKR' },
          bookingDate: undefined,
        }),
      ],
    };
    const receipt = await apply(world, await preview(world, batch));
    expect(receipt.structured).toMatchObject({
      verifiedAsOf: null,
      rows: [{ action: 'create', bookingDate: null }],
    });
    const message = await ingestSample(world, 'credit');
    expect(message.detail?.outcome).toBe('joined');
    expect(message.detail?.transactionId).toBeTypeOf('string');
    await expect(observedMovements(world)).resolves.toMatchObject([
      {
        id: message.detail?.transactionId,
        source: 'agent',
        amount_minor: 1201,
      },
    ]);
    await expect(followUpStatement(world, 1201, 'TRANSFER SAMPLE PAYEE')).resolves.toMatchObject({
      status: 'reconciled',
      verifiedAsOf: '2026-12-08',
      summary: { matchedEstimates: 1, created: 0 },
    });
  });

  it('does not double-post while a purchase SMS and feed apply race', async () => {
    const world = await workspace();
    const input = await preview(world, { ...world.batch, rows: [booked()] });
    const [receipt, message] = await Promise.all([apply(world, input), ingestSample(world, 'purchase')]);
    expect(receipt.text).toMatch(/"status":"applied"|^Error \(conflict\)/u);
    expect(message.detail?.transactionId).toStrictEqual(expect.any(String));
    await expect(observedMovements(world)).resolves.toMatchObject([
      {
        id: message.detail?.transactionId,
        amount_minor: -1201,
      },
    ]);
  });

  it('links an SMS-first purchase and lets a later genuine statement clear the same payment', async () => {
    const world = await workspace();
    const message = await ingestSample(world, 'purchase');
    const id = message.detail?.transactionId;
    const batch = { ...world.batch, rows: [booked({ matchTransactionId: id })] };
    await expect(apply(world, await preview(world, batch))).resolves.toMatchObject({
      structured: { verifiedAsOf: null, rows: [{ action: 'link', transactionId: id }] },
    });
    await expect(followUpStatement(world, -1201, 'PURCHASE SAMPLE KIOSK')).resolves.toMatchObject({
      status: 'reconciled',
      verifiedAsOf: '2026-12-08',
      summary: { matchedEstimates: 1, created: 0 },
    });
  });

  it('holds an indistinguishable delayed SMS for review without adding a third payment', async () => {
    const world = await workspace();
    const batch = { ...world.batch, rows: [booked(), booked()] };
    await expect(apply(world, await preview(world, batch))).resolves.toMatchObject({
      structured: { rows: [{ action: 'create' }, { action: 'create' }] },
    });
    const sms = await ingestSample(world, 'purchase');
    expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
    await expect(
      call(world.handler, world.read, 'get_review_queue', { includeBankFeed: true }),
    ).resolves.toMatchObject({
      structured: {
        heldMessages: [
          {
            originalId: sms.detail?.originalId,
            amount: { minor: -1201, currency: 'LKR' },
            date: '2026-12-03',
            reason: 'bank_feed_overlap',
          },
        ],
      },
    });
    await expect(observedMovements(world)).resolves.toMatchObject([
      { source: 'agent', amount_minor: -1201 },
      { source: 'agent', amount_minor: -1201 },
    ]);
  });

  it('holds two same-day booked rows whose sum is an existing payment, with no feed identity involved', async () => {
    const world = await workspace();
    const sms = await ingestSms(world, { type: 'purchase', amount: '13.00', merchant: 'SAMPLE KIOSK' });
    const rows = [
      booked({ amount: { minor: -1000, currency: 'LKR' } }),
      booked({ amount: { minor: -300, currency: 'LKR' }, description: 'Synthetic fee' }),
    ];
    await expect(apply(world, await preview(world, { ...world.batch, rows }))).resolves.toMatchObject({
      structured: {
        rows: [
          { action: 'hold', reason: 'folded_overlap', candidates: [sms.detail?.transactionId] },
          { action: 'hold', reason: 'folded_overlap', candidates: [sms.detail?.transactionId] },
        ],
      },
    });
    await expect(observedMovements(world)).resolves.toMatchObject([
      { id: sms.detail?.transactionId, source: 'sms', amount_minor: -1300 },
    ]);
  });

  it('holds a later SMS that is the exact sum of two same-day feed postings', async () => {
    const world = await workspace();
    const rows = [
      booked({ amount: { minor: -1000, currency: 'LKR' } }),
      booked({ amount: { minor: -300, currency: 'LKR' }, description: 'Synthetic fee' }),
    ];
    await expect(apply(world, await preview(world, { ...world.batch, rows }))).resolves.toMatchObject({
      structured: { rows: [{ action: 'create' }, { action: 'create' }] },
    });
    const overlap = nextCapture(
      world.batch,
      rows.map((row) => newOccurrence(row)),
    );
    await expect(apply(world, await preview(world, overlap))).resolves.toMatchObject({
      structured: { rows: [{ action: 'observe' }, { action: 'observe' }] },
    });
    const sms = await ingestSms(world, { type: 'purchase', amount: '13.00', merchant: 'SAMPLE KIOSK' });
    expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
    const movements = await observedMovements(world);
    expect(movements.map((row) => row.amount_minor).toSorted((a, b) => a - b)).toStrictEqual([-1000, -300]);
    await expect(followUpStatement(world, -1300, 'PURCHASE SAMPLE KIOSK')).resolves.toMatchObject({
      status: 'held',
      heldReason: { kind: 'bank_feed_overlap' },
      verifiedAsOf: null,
    });
  });

  it('refuses to add a second manual entry over an existing feed movement', async () => {
    const world = await workspace();
    const batch = { ...world.batch, rows: [booked()] };
    await expect(apply(world, await preview(world, batch))).resolves.toMatchObject({
      structured: { rows: [{ action: 'create' }] },
    });
    await expect(manual(world, 'Sample kiosk')).rejects.toMatchObject({ code: 'conflict' });
    await expect(observedMovements(world)).resolves.toMatchObject([{ source: 'agent', amount_minor: -1201 }]);
  });

  it('holds a batch that would put aggregate balances outside safe integer minor units', async () => {
    const world = await workspace();
    const amount = { minor: Number.MAX_SAFE_INTEGER, currency: 'LKR' };
    const input = await preview(world, { ...world.batch, rows: [booked({ amount }), booked({ amount })] });
    await expect(apply(world, input)).resolves.toMatchObject({
      structured: {
        rows: [
          { action: 'hold', reason: 'balance_limit' },
          { action: 'hold', reason: 'balance_limit' },
        ],
      },
    });
    await expect(observedMovements(world)).resolves.toStrictEqual([]);
  });
});
