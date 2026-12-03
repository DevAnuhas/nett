/** The use-cases the demo seed drives (injectable so the seed can be tested in parts). */
import { createAccount, listAccounts } from '../accounts.ts';
import { recordCashCount } from '../entries.ts';
import { getHoldings } from '../goals.ts';
import { importStatement } from '../imports.ts';
import { ingestSms } from '../ingest.ts';
import { setPlan } from '../planning.ts';
import { answerQuestion, dismissQuestion, listOpenQuestions } from '../review.ts';

export interface DemoUseCases {
  createAccount: typeof createAccount;
  listAccounts: typeof listAccounts;
  setPlan: typeof setPlan;
  getHoldings: typeof getHoldings;
  ingestSms: typeof ingestSms;
  importStatement: typeof importStatement;
  listOpenQuestions: typeof listOpenQuestions;
  answerQuestion: typeof answerQuestion;
  dismissQuestion: typeof dismissQuestion;
  recordCashCount: typeof recordCashCount;
}

export const DEMO_USE_CASES: DemoUseCases = {
  createAccount,
  listAccounts,
  setPlan,
  getHoldings,
  ingestSms,
  importStatement,
  listOpenQuestions,
  answerQuestion,
  dismissQuestion,
  recordCashCount,
};
