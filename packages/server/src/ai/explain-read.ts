/**
 * Before the call (docs/ai.md §5.1, §6, §10.4): what Explain and Answer read in their short
 * transaction before the model call. The question or proposal is checked first (it is the person's
 * input), then the gate; the request is built, with its refs and the states its fingerprint will be
 * taken from, all as of this one read; last, the rate, which reserves the call's `ai_calls` row
 * (rate.ts), so a call in flight counts.
 */
import type { AiPorts, ExplanationRequest } from '../contracts-ai-model.ts';
import type { Ctx } from '../db.ts';
import { aiUnavailable, NettError } from '../errors.ts';
import type { ExplainDeps } from './explain-calls.ts';
import { loadExplainSubject } from './explain-context.ts';
import type { ExplainSubject } from './explain-context.ts';
import { buildExplanationRequest } from './payload.ts';
import type { RequestRefs } from './payload.ts';
import {
  askedNames,
  expired,
  isExpired,
  proposalNotFound,
  proposalRow,
  refused,
  requireVersion,
} from './proposals.ts';
import type { ProposalRow, Turn } from './proposals.ts';
import { reserveCall } from './rate.ts';
import { containsPrivateBankText } from './scrub.ts';

/** Everything the call and the write need, read at one moment. */
export interface Prepared {
  ports: AiPorts;
  subject: ExplainSubject;
  request: ExplanationRequest;
  refs: RequestRefs;
  /** The turns the proposal will hold: the words, then each answer. */
  turns: Turn[];
  /** New names already asked about (lower case). */
  asked: string[];
  /** Answer only: the proposal as read (its version is what the answer was given against). */
  proposal: ProposalRow | null;
  /** The call's reserved `ai_calls` row, settled after the call. */
  callId: string;
}

/** The question asked when an answer came with no follow-up pending: more words. */
export const MORE_WORDS = 'Anything else about this payment?';

async function reserveExplanation(ctx: Ctx, deps: ExplainDeps): Promise<string> {
  const id = await reserveCall(ctx, deps.settings);
  const refusal = await deps.reserveBudget?.(ctx, id);
  if (refusal === 'off' || refusal === 'cap') throw aiUnavailable(refusal);
  return id;
}

function request(
  subject: ExplainSubject,
  turns: readonly Turn[],
): { request: ExplanationRequest; refs: RequestRefs } {
  const [first, ...answers] = turns;
  const built = buildExplanationRequest({
    words: first?.text ?? '',
    followUps: answers.map((t) => ({ question: t.answering?.question ?? MORE_WORDS, answer: t.text })),
    currency: subject.currency,
    payment: subject.payment,
    candidates: subject.candidates,
    people: subject.people,
    categories: subject.categories,
    facts: subject.facts,
    ownerName: subject.ownerName,
  });
  if (new TextEncoder().encode(JSON.stringify(built.request)).byteLength > 64 * 1024) {
    throw new NettError(
      'invalid_input',
      'There is too much context to work this out. Choose an answer instead.',
    );
  }
  return built;
}

/** Explain: the question's subject, the gate, the rate, and the request for the words. */
export async function prepareExplain(
  ctx: Ctx,
  deps: ExplainDeps,
  input: { ports: AiPorts | null; questionId: string; words: string },
): Promise<Prepared> {
  const subject = await loadExplainSubject(
    ctx,
    { questionId: input.questionId, words: input.words },
    deps.settings,
  );
  const ports = await deps.gate(ctx, input.ports);
  const turns: Turn[] = [{ text: input.words, answering: null }];
  const built = request(subject, turns);
  // Last: the reservation commits with this transaction, so a refusal above leaves no row.
  const callId = await reserveExplanation(ctx, deps);
  return { ports, subject, ...built, turns, asked: [], proposal: null, callId };
}

/** Answer: the proposal (open, not expired, an Explain one), its question's subject, the gate, the rate. */
export async function prepareAnswer(
  ctx: Ctx,
  deps: ExplainDeps,
  input: { ports: AiPorts | null; proposalId: string; words: string; version?: number | undefined },
): Promise<Prepared> {
  const row = await proposalRow(ctx, input.proposalId);
  if (row === null) throw proposalNotFound();
  if (row.status === 'confirmed') throw refused('confirmed');
  if (row.status === 'undone') throw refused('undone');
  if (isExpired(row, ctx.now)) throw expired();
  if (input.version !== undefined && requireVersion(input.version) !== row.version) throw refused('moved_on');
  if (row.source !== 'explain') {
    throw new NettError(
      'invalid_input',
      'A remembered split takes no answer. Confirm it, or explain the payment instead.',
    );
  }
  if (row.turns.length > deps.settings.maxAnswers) {
    throw new NettError('invalid_input', 'This took too many answers. Explain it again from the start.');
  }
  const turns: Turn[] = [...row.turns, { text: input.words, answering: row.follow_up }];
  const everything = turns.map((t) => t.text).join('\n');
  if (turns.some((turn) => containsPrivateBankText(turn.text)) || containsPrivateBankText(everything)) {
    throw new NettError(
      'invalid_input',
      'Start a new explanation in your own words and leave out bank alerts and account details.',
      { input: 'bank_text' },
    );
  }
  const subject = await loadExplainSubject(
    ctx,
    { questionId: row.question_id, words: everything },
    deps.settings,
  );
  const ports = await deps.gate(ctx, input.ports);
  const built = request(subject, turns);
  const callId = await reserveExplanation(ctx, deps);
  return {
    ports,
    subject,
    ...built,
    turns,
    asked: askedNames(row.turns, row.follow_up),
    proposal: row,
    callId,
  };
}
