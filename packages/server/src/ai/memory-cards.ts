/**
 * The memory proposal a question card shows (contracts-ai.ts QuestionAiFields.proposal, docs/ai.md
 * §7, §10.1): the question's open memory proposal, only while its fingerprint still matches the
 * payment as it is now, which is exactly the check Confirm makes. So a card never offers a proposal
 * Confirm would refuse as stale. Read-only: it never makes, changes or removes a proposal.
 */
import type { ProposalDraft, RememberedSplitProposal } from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { fingerprintOf, loadSubjectStates, subjectOf } from './subject.ts';

interface CardRow {
  id: string;
  question_id: string;
  version: number;
  drafts: ProposalDraft[];
  memory_fact_id: string;
  fact: string;
  subject_fingerprint: string;
}

/** Question id to the memory proposal its card shows; questions with none are absent. */
export async function cardProposals(
  ctx: Ctx,
  questionIds: readonly string[],
): Promise<Map<string, RememberedSplitProposal>> {
  if (questionIds.length === 0) return new Map();
  const rows = await ctx.tx<CardRow[]>`
    select p.id, p.question_id, p.version, p.drafts, p.memory_fact_id, f.fact, p.subject_fingerprint
    from nett.ai_proposals p
    join nett.memory_facts f on f.owner_id = p.owner_id and f.id = p.memory_fact_id
    join nett.questions q on q.owner_id = p.owner_id and q.id = p.question_id and q.status = 'open'
    where p.source = 'memory' and p.status = 'open' and p.question_id = any(${[...questionIds]}::uuid[])`;
  if (rows.length === 0) return new Map();
  const subjects = rows.map((r) => subjectOf(r.drafts));
  const states = await loadSubjectStates(ctx, {
    transactionIds: subjects.flatMap((s) => s.transactionIds),
    placeIds: subjects.flatMap((s) => s.placeIds),
  });
  const shown = new Map<string, RememberedSplitProposal>();
  for (const [i, row] of rows.entries()) {
    const subject = subjects[i];
    // oxlint-disable-next-line no-await-in-loop -- hashing only: the states were read once above
    if (subject === undefined || (await fingerprintOf(states, subject)) !== row.subject_fingerprint) continue;
    shown.set(row.question_id, {
      proposalId: row.id,
      version: row.version,
      preview: row.drafts,
      factId: row.memory_fact_id,
      fact: row.fact,
    });
  }
  return shown;
}
