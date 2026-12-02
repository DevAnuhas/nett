/**
 * Acceptance on the generated bank scenarios (real ComBank + Sampath plug-ins, real file formats):
 * every fact in each expected.json, then answering every question and checking who owes whom.
 * J1 (two banks to the cent), J2, J3, J5 and J9 on real data. Each test replays on its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { asUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, placeId } from './helpers.ts';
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

const RECONCILED = ['two-bank-nov-2026', 'two-bank-dec-2026', 'demo-3-months'];
const HELD = ['broken-row-nov-2026', 'gap-jan-2027'];

/** Open questions by kind over the replayed chain, with no answers given. */
async function expectedOpen(scenario: string): Promise<Record<string, number>> {
  const scenarios = await chain(scenario);
  const all = await Promise.all(scenarios.map(async (s) => loadExpected(s)));
  return countOpen(all.flatMap((e) => e.questions ?? []));
}

/** Ama's December repayment: see the deliberate difference below. */
const AMA_REPAYMENT = { index: 11, sender: 'COMBANK', receivedAt: '2026-12-20T18:15:30+05:30' };

/**
 * What December leaves open once November was answered: the generator's list, November's
 * never-posted estimate (answered by no rule), and Ama's repayment (the deliberate difference).
 */
function leftAfterNovemberAnswers(exp: Awaited<ReturnType<typeof loadExpected>>): Record<string, number> {
  return countOpen(exp.questionsWithEarlierAnswers ?? [], { never_posted: 1, transfer_or_spend: 1 });
}

async function openQuestionsAbout(user: TestUser, transactionId: string | null): Promise<string[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<
      { kind: string }[]
    >`select kind from nett.questions where transaction_id = ${transactionId} and status = 'open'`;
    return rows.map((r) => r.kind);
  });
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
    // Deliberate difference from the generator: Ama's Rs 1,000.00 repayment SMS names no payer, she
    // has no payee alias, and Ama and Nimal both owe exactly Rs 1,000.00 then, so the engine asks
    // (§5.5 attributes people by payee alias). The generator assumes it knows who paid.
    const amaAsked = await openQuestionsAbout(
      ledger.user,
      smsTransaction(result, 'two-bank-dec-2026', AMA_REPAYMENT),
    );
    await answerAll(ledger, result, 'two-bank-dec-2026');
    const people = await peopleBalances(ledger);
    const leftExpected = leftAfterNovemberAnswers(exp);
    expect({ left, amaAsked, people }).toStrictEqual({
      left: leftExpected,
      amaAsked: ['transfer_or_spend'],
      people: exp.peopleBalances.afterAnswers,
    });
  });
});
