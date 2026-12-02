/** Answering a replayed scenario's questions with the answers expected.json gives (saved as rules). */
import { answerQuestion } from '../../../src/review.ts';
import { asUser } from '../helpers.ts';
import { balanceOf } from './helpers.ts';
import { loadExpected, rowTransaction, smsTransaction } from './scenario-kit.ts';
import type { ExpectedQuestion, Ledger, Replayed } from './scenario-kit.ts';

type Answer = NonNullable<ExpectedQuestion['answer']>;
type Submitted = Parameters<typeof answerQuestion>[1]['answer'];

/** The place with this name and kind, created when the user has not made it yet (e.g. Salary). */
async function named(ledger: Ledger, name: string, kind: 'expense' | 'income'): Promise<string> {
  return asUser(ledger.user, async (ctx) => {
    const [row] = await ctx.tx<
      { id: string }[]
    >`select id from nett.accounts where name = ${name} and kind = ${kind}`;
    if (row) return row.id;
    const [made] = await ctx.tx<
      { id: string }[]
    >`insert into nett.accounts (kind, name) values (${kind}, ${name}) returning id`;
    if (!made) throw new Error('place not created');
    return made.id;
  });
}

function person(ledger: Ledger, name: string): string {
  const id = ledger.people[name];
  if (id === undefined) throw new Error(`unknown person ${name}`);
  return id;
}

/** What the journeys answer, as a custom answer saved as a rule; null for answers outside the engine. */
async function submitted(ledger: Ledger, a: Answer): Promise<Submitted | null> {
  switch (a.type) {
    case 'categorize':
    case 'category_transfer': {
      return {
        custom: { type: 'categorize', categoryId: await named(ledger, a.category, 'expense') },
        saveAsRule: true,
      };
    }
    case 'split': {
      const categoryId = await named(ledger, a.category, 'expense');
      const shares = a.people.map((p) => ({ personId: person(ledger, p), weight: 1 }));
      return { custom: { type: 'split', categoryId, myWeight: 1, shares }, saveAsRule: true };
    }
    case 'income': {
      return {
        custom: { type: 'income', incomeAccountId: await named(ledger, a.source, 'income') },
        saveAsRule: true,
      };
    }
    case 'person': {
      return { custom: { type: 'person', personId: person(ledger, a.person) }, saveAsRule: true };
    }
    case 'asset_sale': {
      return { custom: { type: 'asset_sale' }, saveAsRule: false };
    }
    case 'investment': {
      // Moves into an investment place: the demo journeys, not asserted here.
      return null;
    }
    default: {
      return null;
    }
  }
}

/** The open question about the expected question's subject (its SMS or statement row). */
async function openQuestionFor(
  ledger: Ledger,
  replayed: Replayed,
  scenario: string,
  q: ExpectedQuestion,
): Promise<string | null> {
  const { sms, row } = q.subject;
  let txn: string | null = null;
  if (sms) txn = smsTransaction(replayed, scenario, sms);
  else if (row) txn = await rowTransaction(ledger.user, row);
  if (txn === null) return null;
  return asUser(ledger.user, async (ctx) => {
    const [found] = await ctx.tx<{ id: string }[]>`
      select id from nett.questions where transaction_id = ${txn} and kind = ${q.kind} and status = 'open'`;
    return found?.id ?? null;
  });
}

/** Answers every still-open question of the scenario in replay order (earlier rules may have filed later ones). */
export async function answerAll(ledger: Ledger, replayed: Replayed, scenario: string): Promise<number> {
  const exp = await loadExpected(scenario);
  let answered = 0;
  for (const q of exp.questions ?? []) {
    if (!q.answer) continue;
    // oxlint-disable-next-line no-await-in-loop -- answers apply in order: earlier rules file later questions
    const [id, answer] = await Promise.all([
      openQuestionFor(ledger, replayed, scenario, q),
      submitted(ledger, q.answer),
    ]);
    if (id === null || answer === null) continue;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await asUser(ledger.user, async (ctx) => answerQuestion(ctx, { questionId: id, answer }));
    answered += 1;
  }
  return answered;
}

/** Who owes whom (+ they owe me), per person name. */
export async function peopleBalances(ledger: Ledger): Promise<Record<string, number>> {
  const entries = await Promise.all(
    Object.entries(ledger.people).map(async ([name, id]) => {
      const { balance } = await balanceOf(ledger.user, id);
      return [name, balance] as const;
    }),
  );
  return Object.fromEntries(entries);
}
