/**
 * After the call (docs/ai.md §5.2-§5.5, §6): the answer read by the validator, its fingerprint taken
 * from the states read before the call, and the proposal written in a short transaction.
 *
 * - Explain replaces the question's open Explain proposal (a new id, version 1). The question's open
 *   memory proposal, if any, stays: one open proposal per question and source.
 * - Answer adds a version to the same proposal, refused `moved_on` when another answer got there
 *   first (the row is locked, so answers serialise), and refused like any other call once it is
 *   confirmed, undone or expired.
 * Every write moves the 30-minute expiry on.
 */
import type { ExplanationOutput } from '../contracts-ai-model.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { lockQuestionForAnswer } from '../engine/question-rows.ts';
import { questionGone } from './explain-subject.ts';
import type { Prepared } from './explain-read.ts';
import {
  asJson,
  asJsonOrNull,
  expired,
  isExpired,
  proposalNotFound,
  proposalRow,
  refused,
} from './proposals.ts';
import { fingerprintOf, subjectOf } from './subject.ts';
import { validateExplanation } from './validate.ts';
import type { Interpretation } from './validate.ts';

/** What the call made of the words: what the person sees, and the fingerprint Confirm will check. */
export interface Outcome {
  interpretation: Interpretation;
  output: ExplanationOutput;
  fingerprint: string;
}

/** The validator over the model's answer, against exactly what the request sent. */
export async function interpret(prepared: Prepared, output: ExplanationOutput): Promise<Outcome> {
  const interpretation = validateExplanation(output, {
    ...prepared.subject.validation,
    refs: prepared.refs,
    askedNames: prepared.asked,
  });
  const subject = subjectOf(interpretation.drafts);
  // The payment always belongs to the subject, even when nothing could be drafted yet.
  const transactionIds = [...new Set([prepared.subject.payment.transactionId, ...subject.transactionIds])];
  const fingerprint = await fingerprintOf(prepared.subject.states, { ...subject, transactionIds });
  return { interpretation, output, fingerprint };
}

function expiresAt(ctx: Ctx, lifetimeMs: number): Date {
  return new Date(ctx.now.getTime() + lifetimeMs);
}

/** Explain's write: the question still open, its open Explain proposal replaced. */
export async function writeExplain(
  ctx: Ctx,
  prepared: Prepared,
  written: { outcome: Outcome; callId: string; lifetimeMs: number },
): Promise<{ id: string; version: number }> {
  const question = await lockQuestionForAnswer(ctx, prepared.subject.questionId);
  if (question === null || question.status !== 'open') throw questionGone();
  await ctx.tx`
    delete from nett.ai_proposals where question_id = ${question.id} and source = 'explain' and status = 'open'`;
  const { interpretation, output, fingerprint } = written.outcome;
  return one(
    await ctx.tx<{ id: string; version: number }[]>`
      insert into nett.ai_proposals (question_id, transaction_id, source, version, status, turns, model_output,
                                     drafts, follow_up, remember_offer, subject_fingerprint, expires_at, call_ids,
                                     created_at, updated_at)
      values (${question.id}, ${prepared.subject.payment.transactionId}, 'explain', 1, 'open',
              ${asJson(ctx, prepared.turns)}, ${asJson(ctx, output)}, ${asJson(ctx, interpretation.drafts)},
              ${asJsonOrNull(ctx, interpretation.followUp)}::jsonb, ${asJsonOrNull(ctx, interpretation.remember)}::jsonb,
              ${fingerprint}, ${expiresAt(ctx, written.lifetimeMs)}, ${[written.callId]}::uuid[], ${ctx.now}, ${ctx.now})
      returning id, version`,
  );
}

/** Answer's write: the same proposal, one version on, unless something moved first. */
export async function writeAnswer(
  ctx: Ctx,
  prepared: Prepared,
  written: { outcome: Outcome; callId: string; lifetimeMs: number },
): Promise<{ id: string; version: number }> {
  const read = prepared.proposal;
  if (read === null) throw new Error('writeAnswer needs the proposal it answered');
  const row = await proposalRow(ctx, read.id, { lock: true });
  if (row === null) throw proposalNotFound();
  if (row.status === 'confirmed') throw refused('confirmed');
  if (row.status === 'undone') throw refused('undone');
  if (isExpired(row, ctx.now)) throw expired();
  if (row.version !== read.version) throw refused('moved_on');
  const { interpretation, output, fingerprint } = written.outcome;
  return one(
    await ctx.tx<{ id: string; version: number }[]>`
      update nett.ai_proposals set
        version = version + 1, turns = ${asJson(ctx, prepared.turns)}, model_output = ${asJson(ctx, output)},
        drafts = ${asJson(ctx, interpretation.drafts)}, follow_up = ${asJsonOrNull(ctx, interpretation.followUp)}::jsonb,
        remember_offer = ${asJsonOrNull(ctx, interpretation.remember)}::jsonb,
        subject_fingerprint = ${fingerprint}, expires_at = ${expiresAt(ctx, written.lifetimeMs)},
        call_ids = array_append(call_ids, ${written.callId}::uuid), updated_at = ${ctx.now}
      where id = ${row.id}
      returning id, version`,
  );
}
