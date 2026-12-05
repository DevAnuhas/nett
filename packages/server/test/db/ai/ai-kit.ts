/**
 * Rows the AI DB tests build on (docs/ai.md §13), written as the owner through withUser so RLS and
 * the composite keys apply. Facts and proposals are inserted directly: Remember and Explain, which
 * make them, are phase B2's. Synthetic data only.
 */
import { one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import type { RememberedSplitInput } from '../../../src/contracts-ai.ts';

export interface AiSubject {
  /** Two of the owner's people. */
  ama: string;
  kamal: string;
  /** A spending category every owner starts with. */
  eatingOut: string;
  /** A cash payment to SAMPLE CAFE, and the open question about it. */
  transaction: string;
  question: string;
}

async function firstId(rows: Promise<readonly { id: string }[]>, what: string): Promise<string> {
  return one(await rows, what).id;
}

/** Two people, a Rs 1,200 cash payment at SAMPLE CAFE, and its categorize question. */
export async function seedSubject(ctx: Ctx): Promise<AiSubject> {
  const { tx } = ctx;
  const ama = await firstId(
    tx<{ id: string }[]>`insert into nett.accounts (kind, name) values ('person', 'Sample Ama') returning id`,
    'person',
  );
  const kamal = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.accounts (kind, name) values ('person', 'Sample Kamal') returning id`,
    'person',
  );
  const eatingOut = await firstId(
    tx<{ id: string }[]>`select id from nett.accounts where kind = 'expense' and name = 'Eating out'`,
    'category',
  );
  const cash = await firstId(
    tx<{ id: string }[]>`select id from nett.accounts where system_role = 'cash_wallet'`,
    'cash',
  );
  const transaction = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.transactions (kind, state, source, purchase_date, description, merchant)
       values ('purchase', 'estimated', 'manual', '2026-11-20', 'SAMPLE CAFE', 'SAMPLE CAFE') returning id`,
    'transaction',
  );
  await tx`insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
           values (${transaction}, ${cash}, -120000, 'LKR'), (${transaction}, ${eatingOut}, 120000, 'LKR')`;
  const question = await firstId(
    tx<{ id: string }[]>`insert into nett.questions (kind, prompt, options, transaction_id, dedupe_key)
       values ('categorize', 'Rs 1,200.00 at SAMPLE CAFE on 20 Nov. What was it?', '[]', ${transaction},
               ${`txn:${transaction}:categorize`})
       returning id`,
    'question',
  );
  return { ama, kamal, eatingOut, transaction, question };
}

export interface FactSeed {
  fact?: string;
  merchant?: { key: string; label: string } | null;
  split?: RememberedSplitInput | null;
  people?: readonly string[];
  sourceTransaction?: string | null;
  createdAt?: Date;
}

/** A remembered fact as Remember would store it, with its people linked. */
export async function insertFact(ctx: Ctx, seed: FactSeed = {}): Promise<string> {
  const { tx } = ctx;
  const merchant = seed.merchant === undefined ? { key: 'SAMPLE CAFE', label: 'Sample Cafe' } : seed.merchant;
  const at = seed.createdAt ?? ctx.now;
  const id = await firstId(
    tx<{ id: string }[]>`
      insert into nett.memory_facts (fact, original_words, merchant_key, merchant_label, split,
                                     source_transaction_id, source_date, created_via, created_at, updated_at)
      values (${seed.fact ?? 'Sample Cafe lunches are split equally with Ama.'}, 'Ama and I split lunch',
              ${merchant?.key ?? null}, ${merchant?.label ?? null},
              ${seed.split === undefined || seed.split === null ? null : tx.json(seed.split)}::jsonb,
              ${seed.sourceTransaction ?? null}, '2026-11-20', 'seed', ${at}, ${at})
      returning id`,
    'fact',
  );
  const people = seed.people ?? [];
  if (people.length > 0) {
    await tx`insert into nett.memory_fact_people (fact_id, person_id)
             select ${id}, unnest(${[...people]}::uuid[])`;
  }
  return id;
}

/** A pre-fill from a fact on a question (a memory proposal), open or already confirmed. */
export async function insertMemoryProposal(
  ctx: Ctx,
  subject: AiSubject,
  opts: { factId: string; status: 'open' | 'confirmed' },
): Promise<string> {
  const confirmedAt = opts.status === 'confirmed' ? ctx.now : null;
  return firstId(
    ctx.tx<{ id: string }[]>`
      insert into nett.ai_proposals (question_id, transaction_id, source, memory_fact_id, subject_fingerprint,
                                     status, confirmed_at)
      values (${subject.question}, ${subject.transaction}, 'memory', ${opts.factId}, 'sample-fingerprint',
              ${opts.status}, ${confirmedAt})
      returning id`,
    'proposal',
  );
}

/** An even split of a Sample Cafe bill between the owner and Ama. */
export function evenSplit(subject: AiSubject): RememberedSplitInput {
  return { categoryId: subject.eatingOut, myWeight: 1, shares: [{ personId: subject.ama, weight: 1 }] };
}
