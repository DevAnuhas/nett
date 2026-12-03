/**
 * Acceptance on the generated bank scenarios (real ComBank + Sampath plug-ins, real file formats):
 * every fact in each expected.json, then answering every question and checking who owes whom.
 * J1 (two banks to the cent), J2, J3, J5 and J9 on real data. Each test replays on its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import type { QuestionCard } from '../../../src/contracts.ts';
import { answerQuestion, getQuestion } from '../../../src/review.ts';
import { balanceOf, linesOf, placeId } from './helpers.ts';
import { answerAll, peopleBalances } from './scenario-answers.ts';
import {
  checkImports,
  checkMatches,
  checkMovements,
  checkOtps,
  checkOutcomes,
  countOpen,
  openKinds,
} from './scenario-checks.ts';
import { chain, loadExpected, replay, scenarioLedger, smsTransaction } from './scenario-kit.ts';

const RECONCILED = ['two-bank-nov-2026', 'two-bank-dec-2026', 'demo-3-months', 'history-aug-nov-2026'];
const HELD = ['broken-row-nov-2026', 'gap-jan-2027'];

/** Open questions by kind over the replayed chain, with no answers given. */
async function expectedOpen(scenario: string): Promise<Record<string, number>> {
  const scenarios = await chain(scenario);
  const all = await Promise.all(scenarios.map(async (s) => loadExpected(s)));
  return countOpen(all.flatMap((e) => e.questions ?? []));
}

/** Ama's December repayment SMS: the statement row names her by payee alias, which settles it (D-025). */
const AMA_REPAYMENT = { index: 11, sender: 'COMBANK', receivedAt: '2026-12-20T18:15:30+05:30' };

/**
 * What December leaves open once November was answered: the generator's list plus November's
 * never-posted estimate (no rule answers that one).
 */
function leftAfterNovemberAnswers(exp: Awaited<ReturnType<typeof loadExpected>>): Record<string, number> {
  return countOpen(exp.questionsWithEarlierAnswers ?? [], { never_posted: 1 });
}

async function openQuestionsAbout(user: TestUser, transactionId: string | null): Promise<string[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<
      { kind: string }[]
    >`select kind from nett.questions where transaction_id = ${transactionId} and status = 'open'`;
    return rows.map((r) => r.kind);
  });
}

/** The open question whose prompt names this payer. */
async function openQuestionNaming(user: TestUser, payer: string): Promise<QuestionCard> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ id: string }[]>`
      select id from nett.questions where status = 'open' and prompt like ${`%${payer}%`}`;
    if (!row) throw new Error(`no open question about ${payer}`);
    return getQuestion(ctx, row.id);
  });
}

/** Answers with the pre-selected best guess: the rule it saved and the lines it left. */
async function oneTap(user: TestUser, card: QuestionCard) {
  const answered = await asUser(user, async (ctx) =>
    answerQuestion(ctx, { questionId: card.id, answer: { optionId: card.bestOptionId } }),
  );
  if (answered.transactionId === null) throw new Error('the answer touched no transaction');
  return { rule: answered.rule, lines: await linesOf(user, answered.transactionId) };
}

describe('generated bank scenarios', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function replayed(scenario: string) {
    const ledger = await scenarioLedger(`sc-${scenario.slice(0, 12)}`);
    users.push(ledger.user);
    return { ledger, result: await replay(ledger, scenario) };
  }

  it.each([...RECONCILED, ...HELD])(
    '%s: imports reconcile to the cent or are held exactly as expected (J1, J9)',
    async (scenario) => {
      const { ledger, result } = await replayed(scenario);
      const problems = [...(await checkImports(ledger, result, scenario)), ...(await checkOtps(ledger))];
      expect(problems).toStrictEqual([]);
    },
  );

  it.each(RECONCILED)(
    '%s: every SMS, transfer, fee, FX, refund, cancel and decline lands as expected (J2)',
    async (scenario) => {
      const { ledger, result } = await replayed(scenario);
      const problems = [
        ...(await checkMatches(ledger, result, scenario)),
        ...(await checkMovements(ledger, scenario)),
        ...(await checkOutcomes(ledger, result, scenario)),
      ];
      expect(problems).toStrictEqual([]);
    },
  );

  it.each(RECONCILED)('%s: raises exactly the expected questions', async (scenario) => {
    const { ledger } = await replayed(scenario);
    const [actual, wanted] = await Promise.all([openKinds(ledger.user), expectedOpen(scenario)]);
    expect(actual).toStrictEqual(wanted);
  });

  it('demo-3-months: the car sale guesses "Sold something", never Salary, and one tap books an asset sale', async () => {
    const { ledger } = await replayed('demo-3-months');
    const card = await openQuestionNaming(ledger.user, 'SAMPLE AUTO TRADERS');
    const answered = await oneTap(ledger.user, card);
    expect({
      prompt: card.prompt,
      options: card.options.map((o) => o.label),
      ...answered,
    }).toStrictEqual({
      prompt: 'Rs 1,850,000.00 from SAMPLE AUTO TRADERS on 3 Oct. What was it?',
      options: [
        'Sold something (not income)',
        'Other income',
        'Transfer from Sampath savings',
        'Interest',
        'Something else',
      ],
      rule: null,
      lines: [
        ['ComBank savings', 185_000_000],
        ['Asset sales', -185_000_000],
      ],
    });
  });

  it('two-bank-nov-2026: answering every question files everything and settles who owes whom (J3, J5)', async () => {
    const { ledger, result } = await replayed('two-bank-nov-2026');
    const answered = await answerAll(ledger, result, 'two-bank-nov-2026');
    const rentId = await asUser(ledger.user, async (ctx) => placeId(ctx, 'Rent'));
    const [people, open, rent, exp] = await Promise.all([
      peopleBalances(ledger),
      openKinds(ledger.user),
      balanceOf(ledger.user, rentId),
      loadExpected('two-bank-nov-2026'),
    ]);
    expect({ people, open, rent: rent.balance, answeredSome: answered > 0 }).toStrictEqual({
      people: exp.peopleBalances.afterAnswers,
      open: { never_posted: 1 },
      rent: 1_500_000,
      answeredSome: true,
    });
  });

  it('two-bank-dec-2026: November rules file December; what is left and who owes whom match (J3, J5)', async () => {
    const ledger = await scenarioLedger('sc-dec-answers');
    users.push(ledger.user);
    const result = await replay(ledger, 'two-bank-nov-2026');
    await answerAll(ledger, result, 'two-bank-nov-2026');
    await replay(ledger, 'two-bank-dec-2026', result);
    const exp = await loadExpected('two-bank-dec-2026');
    const left = await openKinds(ledger.user);
    // The SMS names no payer (Ama and Nimal both owe exactly Rs 1,000.00 then: a question, D-025);
    // the December statement row names Ama by alias and settles it, closing that question.
    const amaAsked = await openQuestionsAbout(
      ledger.user,
      smsTransaction(result, 'two-bank-dec-2026', AMA_REPAYMENT),
    );
    await answerAll(ledger, result, 'two-bank-dec-2026');
    const people = await peopleBalances(ledger);
    const leftExpected = leftAfterNovemberAnswers(exp);
    expect({ left, amaAsked, people }).toStrictEqual({
      left: leftExpected,
      amaAsked: [],
      people: exp.peopleBalances.afterAnswers,
    });
  });
});
