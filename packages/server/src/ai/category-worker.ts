// oxlint-disable import/max-dependencies -- orchestration ties the queue, target locks, model and ledger writes together
/** Lease a category question, call the model outside Postgres, then apply only a current result. */
import type { AiPorts, CategoryDecision } from '../contracts-ai-model.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { one, withUser } from '../db.ts';
import { loadHistory } from '../engine/context.ts';
import { afterPosted } from '../engine/hooks.ts';
import { loadPlaces } from '../engine/places.ts';
import { loadQuestionRow, lockTransactions } from '../engine/question-rows.ts';
import { reclassify } from '../engine/reclassify.ts';
import { jsonValue } from '../engine/rows.ts';
import { mapLimit } from '../platform/concurrency.ts';
import { claimAiCategories } from '../system.ts';
import type { AiUnavailableReason } from '../errors.ts';
import { aiUnavailableReason } from '../errors.ts';
import { lockQuestionsOf } from './locks.ts';
import { callAi, settleCall } from './explain-calls.ts';
import { reserveLiveBudget } from './budget.ts';
import { CATEGORY_SETTINGS, CATEGORY_THRESHOLDS, DECISION_PRICES } from './config.ts';
import { descriptorForModel } from './explain-subject.ts';
import { checkAiGate } from './gate.ts';
import { categoryPlan, categorySubject } from './category-policy.ts';
import type { CategoryPlan, CategorySubject } from './category-policy.ts';
import { setCategoryPreselection } from './category-preselection.ts';
import { CATEGORY_PUSH_WAIT_MS, settleCategoryJob } from './category-queue.ts';
import type { CategoryLease } from './category-queue.ts';
import { availableCategories, categoryOwnerName, categoryPayments } from './category-subject.ts';
import type { CategoryPayment } from './category-subject.ts';
import { IN_FLIGHT } from './rate.ts';

interface PreparedCategory {
  payments: readonly CategoryPayment[];
  subject: CategorySubject;
  callId: string;
  ports: AiPorts;
}

function scopeOf(lease: CategoryLease) {
  return {
    questionIds: [lease.question_id],
    groupKey: lease.group_key,
    currency: lease.group_currency,
    undecidedOnly: true,
  };
}

interface LockedCategoryJob {
  call_id: string | null;
  request_question_ids: string[];
}

async function lockCategoryOwner(ctx: Ctx): Promise<boolean> {
  const [row] = await ctx.tx<{ locked: boolean }[]>`select nett.ai_lock_category_owner() as locked`;
  return row?.locked === true;
}

async function lockLease(ctx: Ctx, lease: CategoryLease): Promise<LockedCategoryJob | null> {
  const [job] = await ctx.tx<LockedCategoryJob[]>`
    select call_id, request_question_ids from nett.ai_jobs
    where id = ${lease.id} and state = 'running' and attempts = ${lease.attempts}
      and lease_until > ${ctx.now} for update`;
  return job ?? null;
}

type DecisionRecord =
  | { outcome: 'unavailable'; reason: AiUnavailableReason; callId: string | null }
  | { outcome: 'auto_filed' | 'asked'; model: CategoryDecision; plan: CategoryPlan; callId: string };

async function recordDecision(
  ctx: Ctx,
  payment: CategoryPayment,
  groupKey: string | null,
  record: DecisionRecord,
): Promise<void> {
  const answer = record.outcome === 'unavailable' ? null : record.model;
  const plan = record.outcome === 'unavailable' ? null : record.plan;
  const reason = record.outcome === 'unavailable' ? record.reason : null;
  await ctx.tx`
    insert into nett.ai_decisions (call_id, transaction_id, question_id, group_key, needs_owner_bps,
      business_known_bps, top_category_id, top_category_bps, scores, thresholds, threshold_version,
      outcome, unavailable_reason, created_at)
    values (${record.callId}, ${payment.transaction.id}, ${payment.questionId}, ${groupKey},
      ${answer?.needsOwnerBps ?? null}, ${answer?.businessKnownBps ?? null}, ${plan?.categoryId ?? null},
      ${plan?.scoreBps ?? null}, ${answer === null ? null : ctx.tx.json(jsonValue(answer.categories.slice(0, 3)))},
      ${ctx.tx.json(jsonValue(CATEGORY_THRESHOLDS))}, ${CATEGORY_THRESHOLDS.version}, ${record.outcome},
      ${reason}, ${ctx.now})`;
}

async function unavailable(
  ctx: Ctx,
  lease: CategoryLease,
  payments: readonly CategoryPayment[],
  failure: { reason: AiUnavailableReason; callId: string | null },
): Promise<void> {
  const { reason, callId } = failure;
  for (const payment of payments) {
    // oxlint-disable-next-line no-await-in-loop -- the lease's payment records are written in order
    await recordDecision(ctx, payment, lease.group_key, { outcome: 'unavailable', reason, callId });
  }
  await settleCategoryJob(ctx, lease, reason);
}

async function prepare(
  ctx: Ctx,
  lease: CategoryLease,
  ports: AiPorts | null,
): Promise<PreparedCategory | null> {
  if (!(await lockCategoryOwner(ctx))) return null;
  const places = await loadPlaces(ctx);
  const seen = await categoryPayments(ctx, scopeOf(lease), places);
  const ids = seen.map((payment) => payment.transaction.id);
  await lockTransactions(ctx, ids);
  await lockQuestionsOf(ctx, ids);
  const job = await lockLease(ctx, lease);
  if (job === null) return null;
  const current = await categoryPayments(ctx, scopeOf(lease), places);
  const payments = current.filter((payment) => ids.includes(payment.transaction.id));
  const [first] = payments;
  if (first === undefined) {
    await settleCategoryJob(ctx, lease, null);
    return null;
  }
  const eligible = payments.filter((p) => p.currency === first.currency && p.direction === first.direction);
  if (job.call_id !== null) {
    // Reclaim only the original request's questions. Arrivals during that call have a successor.
    const requested = new Set(job.request_question_ids);
    const original = eligible.filter(({ questionId }) => requested.has(questionId));
    await unavailable(ctx, lease, original, { reason: 'outage', callId: job.call_id });
    return null;
  }
  const gate = await checkAiGate(ctx, ports);
  if (!gate.enabled || ports === null) {
    await unavailable(ctx, lease, eligible, { reason: gate.enabled ? 'off' : gate.reason, callId: null });
    return null;
  }
  const categories = availableCategories(places);
  if (categories.length < 2 || categories.length > 255) {
    await unavailable(ctx, lease, eligible, { reason: 'outage', callId: null });
    return null;
  }
  const subject = categorySubject({
    descriptor: descriptorForModel(first.transaction),
    ownerName: await categoryOwnerName(ctx),
    direction: first.direction,
    currency: first.currency,
    categories,
  });
  const call = one(
    await ctx.tx<{ id: string }[]>`
    insert into nett.ai_calls (kind, model, prompt_version, price_version, started_at, latency_ms, outcome, error_code)
    values ('category', ${CATEGORY_SETTINGS.model}, ${CATEGORY_SETTINGS.promptVersion}, ${DECISION_PRICES.version},
      ${ctx.now}, 0, 'outage', ${IN_FLIGHT}) returning id`,
    'category call',
  );
  const refusal = await reserveLiveBudget(ctx, call.id);
  if (refusal !== null) {
    await ctx.tx`select nett.ai_settle_call(${call.id}, 'outage', 0, 0, 0, 0, ${refusal}, null)`;
    await unavailable(ctx, lease, eligible, { reason: refusal, callId: call.id });
    return null;
  }
  await ctx.tx`update nett.ai_jobs set call_id = ${call.id},
    request_question_ids = ${eligible.map(({ questionId }) => questionId)}::uuid[] where id = ${lease.id}`;
  return { payments: eligible, subject, callId: call.id, ports };
}

/** Hold the exact payments and questions represented in the request before changing any of them. */
async function currentPayments(
  ctx: Ctx,
  lease: CategoryLease,
  prepared: PreparedCategory,
  places: Awaited<ReturnType<typeof loadPlaces>>,
): Promise<CategoryPayment[]> {
  const ids = prepared.payments.map((p) => p.transaction.id);
  await lockTransactions(ctx, ids);
  await lockQuestionsOf(ctx, ids);
  // Do not use the result after an expired lease has been reclaimed or after a payment changed.
  const current = await categoryPayments(ctx, scopeOf(lease), places);
  const sent = new Map(prepared.payments.map((p) => [p.questionId, JSON.stringify(p)]));
  return current.filter((p) => sent.get(p.questionId) === JSON.stringify(p));
}

/** If a push already escaped the wait, leave the payment and the question for the person. */
async function mayAutoFileBeforePush(ctx: Ctx, questionId: string): Promise<boolean> {
  const [notification] = await ctx.tx<{ pending: boolean }[]>`
    select (sent_at is null and claimed_until is null
       and created_at > ${new Date(ctx.now.getTime() - CATEGORY_PUSH_WAIT_MS)}) as pending
    from nett.notifications where dedupe_key = ${`question:${questionId}`}
    for update`;
  return notification?.pending ?? true;
}

async function settlePayment(
  ctx: Ctx,
  payment: CategoryPayment,
  plan: CategoryPlan,
  places: Awaited<ReturnType<typeof loadPlaces>>,
): Promise<'auto_filed' | 'asked'> {
  const question = await loadQuestionRow(ctx, payment.questionId);
  if (question === null) return 'asked';
  const category = places.get(plan.categoryId);
  if (plan.autoFile && question.provenance !== 'rule' && (await mayAutoFileBeforePush(ctx, question.id))) {
    await reclassify(ctx, places, payment.transaction, {
      action: { type: 'categorize', categoryId: plan.categoryId },
      ruleId: null,
      confidence: Math.floor(plan.scoreBps / 100),
      classifiedVia: 'ai',
    });
    await ctx.tx`
      update nett.questions set status = 'auto_resolved' where id = ${question.id}`;
    await ctx.tx`
      update nett.notifications set sent_at = ${ctx.now}, error = 'ai_filed', claimed_until = null
      where dedupe_key = ${`question:${question.id}`} and sent_at is null`;
    await afterPosted(ctx, [payment.transaction.id]);
    return 'auto_filed';
  }
  if (question.provenance !== 'none') return 'asked';
  const existing = question.options.find(
    (option) => option.action.type === 'categorize' && option.action.categoryId === plan.categoryId,
  );
  const picked = existing ?? {
    id: 'suggested',
    label: category.name,
    action: { type: 'categorize', categoryId: plan.categoryId },
    rulable: true,
  };
  await setCategoryPreselection(ctx, question.id, question.options, { picked, provenance: 'suggested' });
  return 'asked';
}

async function applyDecision(
  ctx: Ctx,
  lease: CategoryLease,
  prepared: PreparedCategory,
  model: CategoryDecision,
): Promise<void> {
  const places = await loadPlaces(ctx);
  const payments = await currentPayments(ctx, lease, prepared, places);
  if ((await lockLease(ctx, lease)) === null) return;
  const gate = await checkAiGate(ctx, prepared.ports);
  if (!gate.enabled) {
    return unavailable(ctx, lease, payments, { reason: gate.reason, callId: prepared.callId });
  }
  const history = await loadHistory(
    ctx,
    places,
    payments.flatMap((p) => p.transaction.merchant ?? []),
  );
  for (const payment of payments) {
    const { merchant } = payment.transaction;
    const latest = merchant === null ? null : (history.get(merchant)?.[0] ?? null);
    const plan = categoryPlan(model, prepared.subject.categoryIds, latest);
    const category = plan === null ? undefined : places.byId.get(plan.categoryId);
    if (plan === null || category?.kind !== 'expense' || category.archived || category.systemRole !== null) {
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- questions update under their payment locks
    const outcome = await settlePayment(ctx, payment, plan, places);
    // oxlint-disable-next-line no-await-in-loop -- the result and its decision record are atomic
    await recordDecision(ctx, payment, lease.group_key, { outcome, model, plan, callId: prepared.callId });
  }
  await settleCategoryJob(ctx, lease, null);
}

export async function runCategoryLease(
  sql: Sql,
  lease: CategoryLease,
  ports: AiPorts | null,
  now: () => Date = () => new Date(),
): Promise<void> {
  const actor: Actor = {
    type: 'system',
    userId: lease.owner_id,
    id: 'ai-category',
    label: 'AI category dispatcher',
  };
  const prepared = await withUser(sql, actor, async (ctx) => prepare(ctx, lease, ports), { now: now() });
  if (prepared === null) return;

  const call = await callAi(
    async (signal) => prepared.ports.model.decideCategory(prepared.subject.request, signal),
    { startedAt: now(), timeoutMs: CATEGORY_SETTINGS.modelTimeoutMs, clock: () => now().getTime() },
  );
  await withUser(
    sql,
    actor,
    async (ctx) => {
      await settleCall(ctx, prepared.callId, call, DECISION_PRICES);
    },
    { now: now() },
  );
  await withUser(
    sql,
    actor,
    async (ctx) => {
      if (!(await lockCategoryOwner(ctx))) return;
      if (call.ok) {
        await applyDecision(ctx, lease, prepared, call.answer.value);
        return;
      }
      const places = await loadPlaces(ctx);
      const current = await currentPayments(ctx, lease, prepared, places);
      if ((await lockLease(ctx, lease)) === null) return;
      await unavailable(ctx, lease, current, {
        reason: aiUnavailableReason(call.error) ?? 'outage',
        callId: prepared.callId,
      });
    },
    { now: now() },
  );
}

/** The same bounded dispatcher handles the insert wake and the scheduled recovery pass. */
export async function dispatchCategoryJobs(
  sql: Sql,
  ports: AiPorts | null,
  now: () => Date = () => new Date(),
  afterLease?: (ownerId: string) => Promise<unknown>,
): Promise<void> {
  if (ports === null) return;
  const batchSize = 4;
  for (let batch = 0; batch < 3; batch += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one bounded batch at a time
    const leases = await claimAiCategories(sql, now(), batchSize);
    if (leases.length === 0) break;
    // oxlint-disable-next-line no-await-in-loop -- queue leases are processed before claiming another batch
    await mapLimit(leases, batchSize, async (lease) => {
      // A lost worker gives the lease back after expiry. Never log the payment or the model payload.
      await runCategoryLease(sql, lease, ports, now).catch(() => null);
      await afterLease?.(lease.owner_id).catch(() => null);
    });
  }
}
