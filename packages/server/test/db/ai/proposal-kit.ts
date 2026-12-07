/**
 * What the proposal DB tests build on (docs/ai.md §5, §6; ai/explain.ts, confirm.ts, undo.ts,
 * remember.ts): the acceptance example as real entries made through the real use-cases, a scripted
 * model in place of OpenAI, and the seams that keep these files off Nett's global AI state (a gate
 * that only asks for a model, a spend recorder that notes the cost). Only gate.test.ts touches the
 * real gate and the spend rows. Synthetic data only.
 */
import { EXPLAIN_SETTINGS } from '../../../src/ai/config.ts';
import type { ExplainDeps } from '../../../src/ai/explain-calls.ts';
import { explainUseCases } from '../../../src/ai/explain.ts';
import type { ExplainUseCases } from '../../../src/ai/explain.ts';
import type { AiCaller, AnswerAuditAction, ExplainAuditAction } from '../../../src/contracts-ai.ts';
import type { AiPorts, ExplanationOutput, ExplanationRequest } from '../../../src/contracts-ai-model.ts';
import type { Actor, Ctx } from '../../../src/db.ts';
import { one } from '../../../src/db.ts';
import { addTransaction } from '../../../src/entries.ts';
import { aiUnavailable } from '../../../src/errors.ts';
import type { TestUser } from '../helpers.ts';

/** The clock every proposal test runs at: after every entry below, before any expiry. */
export const NOW = new Date('2026-11-30T10:00:00+05:30');

export function minutesLater(minutes: number, from: Date = NOW): Date {
  return new Date(from.getTime() + minutes * 60_000);
}

/** The acceptance example's places and entries, by name. */
export interface World {
  ama: string;
  kamal: string;
  nimal: string;
  subscriptions: string;
  cash: string;
  /** The Rs 4,000 bill at SAMPLE HOSTING and its open categorize question. */
  bill: string;
  billQuestion: string;
  /** Ama's and Kamal's Rs 1,000 payments in, and an older one from Ama, all in the window. */
  amaIn: string;
  kamalIn: string;
  oldAmaIn: string;
}

async function idOf(rows: Promise<readonly { id: string }[]>, what: string): Promise<string> {
  return one(await rows, what).id;
}

async function questionOf(ctx: Ctx, transactionId: string): Promise<string> {
  return idOf(
    ctx.tx<{ id: string }[]>`
      select id from nett.questions where transaction_id = ${transactionId} and status = 'open'
      order by created_at limit 1`,
    'question',
  );
}

async function moneyIn(ctx: Ctx, description: string, date: string): Promise<string> {
  const detail = await addTransaction(ctx, {
    amount: { minor: 100_000, currency: 'LKR' },
    direction: 'in',
    description,
    date,
    accountId: await idOf(
      ctx.tx<{ id: string }[]>`select id from nett.accounts where system_role = 'cash_wallet'`,
      'cash',
    ),
  });
  return detail.id;
}

/** The acceptance example, made with the real entries use-case (run at NOW). */
export async function seedWorld(ctx: Ctx): Promise<World> {
  const person = async (name: string): Promise<string> =>
    idOf(
      ctx.tx<
        { id: string }[]
      >`insert into nett.accounts (kind, name) values ('person', ${name}) returning id`,
      name,
    );
  const ama = await person('Sample Ama');
  const kamal = await person('Sample Kamal');
  const nimal = await person('Sample Nimal');
  const subscriptions = await idOf(
    ctx.tx<{ id: string }[]>`select id from nett.accounts where kind = 'expense' and name = 'Subscriptions'`,
    'category',
  );
  const cash = await idOf(
    ctx.tx<{ id: string }[]>`select id from nett.accounts where system_role = 'cash_wallet'`,
    'cash',
  );
  const bill = await addTransaction(ctx, {
    amount: { minor: 400_000, currency: 'LKR' },
    direction: 'out',
    description: 'SAMPLE HOSTING',
    merchant: 'SAMPLE HOSTING',
    date: '2026-11-28',
  });
  return {
    ama,
    kamal,
    nimal,
    subscriptions,
    cash,
    bill: bill.id,
    billQuestion: await questionOf(ctx, bill.id),
    amaIn: await moneyIn(ctx, 'CEFT SAMPLE AMA', '2026-11-27'),
    kamalIn: await moneyIn(ctx, 'CEFT SAMPLE KAMAL', '2026-11-29'),
    oldAmaIn: await moneyIn(ctx, 'CEFT SAMPLE AMA', '2026-11-20'),
  };
}

/** Another open payment question for the same merchant (for memory proposals). */
export async function anotherBill(
  ctx: Ctx,
  opts: { merchant?: string; minor?: number } = {},
): Promise<{ id: string; question: string }> {
  const detail = await addTransaction(ctx, {
    amount: { minor: opts.minor ?? 600_000, currency: 'LKR' },
    direction: 'out',
    description: opts.merchant ?? 'SAMPLE HOSTING',
    merchant: opts.merchant ?? 'SAMPLE HOSTING',
    date: '2026-11-29',
  });
  return { id: detail.id, question: await questionOf(ctx, detail.id) };
}

/** The ref the request gave a payment, found by its descriptor and date. */
export function refOf(request: ExplanationRequest, descriptor: string, date: string): string {
  const found = request.candidates.find((c) => c.descriptor === descriptor && c.date === date);
  if (found === undefined) throw new Error(`no candidate ${descriptor} on ${date}`);
  return found.ref;
}

export function personRef(request: ExplanationRequest, name: string): string {
  const found = request.people.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no person ${name}`);
  return found.ref;
}

export function categoryRef(request: ExplanationRequest, name: string): string {
  const found = request.categories.find((c) => c.name === name);
  if (found === undefined) throw new Error(`no category ${name}`);
  return found.ref;
}

/** The acceptance example's answer, written against the request's own refs. */
export function acceptanceAnswer(request: ExplanationRequest): ExplanationOutput {
  const ama = personRef(request, 'Sample Ama');
  const kamal = personRef(request, 'Sample Kamal');
  const nimal = personRef(request, 'Sample Nimal');
  const amaIn = refOf(request, 'CEFT SAMPLE AMA', '2026-11-27');
  const kamalIn = refOf(request, 'CEFT SAMPLE KAMAL', '2026-11-29');
  return {
    understood: true,
    category: categoryRef(request, 'Subscriptions'),
    my_share: '1000.00',
    shares: [
      {
        person: ama,
        amount: '1000.00',
        relation: 'already_paid',
        settled_by_transaction_id: amaIn,
        settled_in_cash: false,
      },
      {
        person: kamal,
        amount: '1000.00',
        relation: 'already_paid',
        settled_by_transaction_id: kamalIn,
        settled_in_cash: false,
      },
      {
        person: nimal,
        amount: '1000.00',
        relation: 'already_paid',
        settled_by_transaction_id: null,
        settled_in_cash: true,
      },
    ],
    link_transaction_ids: [amaIn, kamalIn],
    new_cash_entries: [{ person: nimal, amount: '1000.00', date: null }],
    remember: {
      fact: 'Sample Hosting bills are split equally with Ama, Kamal and Nimal.',
      merchant: 'SAMPLE HOSTING',
      people: [ama, kamal, nimal],
      split_method: 'equal',
    },
    follow_up_question: null,
  };
}

/** A simple answer: half to the category, half owed by Ama, with an equal-split offer. */
export function halfWithAma(request: ExplanationRequest): ExplanationOutput {
  const total = request.payment.amount.replace('-', '');
  const [whole = '0'] = total.split('.');
  const half = `${Number(whole) / 2}.00`;
  return {
    understood: true,
    category: categoryRef(request, 'Subscriptions'),
    my_share: half,
    shares: [
      {
        person: personRef(request, 'Sample Ama'),
        amount: half,
        relation: 'owes',
        settled_by_transaction_id: null,
        settled_in_cash: false,
      },
    ],
    link_transaction_ids: [],
    new_cash_entries: [],
    remember: {
      fact: 'Sample Hosting bills are split with Ama.',
      merchant: 'SAMPLE HOSTING',
      people: [personRef(request, 'Sample Ama')],
      split_method: 'equal',
    },
    follow_up_question: null,
  };
}

export type Script = (
  request: ExplanationRequest,
  signal: AbortSignal,
) => ExplanationOutput | Promise<ExplanationOutput>;

/** A model that answers by script and keeps every request it was sent. */
export function scriptedModel(script: Script): { ports: AiPorts; requests: ExplanationRequest[] } {
  const requests: ExplanationRequest[] = [];
  return {
    requests,
    ports: {
      model: {
        decideCategory: async () => {
          throw new Error('B2 never calls the category model');
        },
        readExplanation: async (request, signal) => {
          requests.push(request);
          const value = await script(request, signal);
          return {
            value,
            usage: { model: EXPLAIN_SETTINGS.model, inputTokens: 1000, outputTokens: 200, latencyMs: 5 },
          };
        },
      },
    },
  };
}

/** A model that always fails as the port does. */
export function failingModel(reason: 'timeout' | 'outage'): AiPorts {
  return {
    model: {
      decideCategory: async () => {
        throw new Error('B2 never calls the category model');
      },
      readExplanation: async () => {
        throw aiUnavailable(reason);
      },
    },
  };
}

/** The seams: a gate that only asks for a model, and a spend recorder that notes each cost. */
export function testDeps(spend: number[] = []): { deps: ExplainDeps; spend: number[] } {
  return {
    spend,
    deps: {
      gate: async (_ctx, ports) => {
        if (ports === null) throw aiUnavailable('off');
        return ports;
      },
      recordSpend: async (_sql, _actor, cost) => {
        spend.push(cost);
      },
      settings: EXPLAIN_SETTINGS,
      clock: () => 0,
    },
  };
}

/** Explain and Answer over the test seams. */
export function aiUseCases(spend: number[] = []): ExplainUseCases & { spend: number[] } {
  const { deps } = testDeps(spend);
  return { ...explainUseCases(deps), spend };
}

export function webActor(user: TestUser): Actor {
  return { type: 'web', userId: user.userId };
}

export function agentActor(user: TestUser): Actor {
  return {
    type: 'agent_token',
    userId: user.userId,
    id: crypto.randomUUID(),
    label: 'Sample agent',
    scope: 'read_write',
  };
}

export function explainCaller(actor: Actor): AiCaller<ExplainAuditAction> {
  return { actor, audit: { action: actor.type === 'web' ? 'web.explain_question' : 'mcp.explain_question' } };
}

export function answerCaller(actor: Actor): AiCaller<AnswerAuditAction> {
  return { actor, audit: { action: actor.type === 'web' ? 'web.answer_proposal' : 'mcp.answer_proposal' } };
}

/**
 * A model whose calls meet: each waits inside the call until `count` calls are inside together, runs
 * `inside` (a probe), then answers by script. If they never all arrive (something serialised them),
 * the call fails after `waitMs`.
 */
export function rendezvousModel(
  count: number,
  opts: { inside: () => Promise<void>; script: Script; waitMs: number },
): AiPorts {
  const waiting: (() => void)[] = [];
  const timeout = async (): Promise<never> => {
    // oxlint-disable-next-line promise/avoid-new -- a plain delay
    await new Promise<void>((resolve) => {
      setTimeout(resolve, opts.waitMs);
    });
    throw new Error('the calls never met: something held them apart');
  };
  return scriptedModel(async (request, signal) => {
    // oxlint-disable-next-line promise/avoid-new -- each call waits here until all have arrived
    const arrived = new Promise<void>((resolve) => {
      waiting.push(resolve);
    });
    if (waiting.length === count) for (const open of waiting) open();
    await Promise.race([arrived, timeout()]);
    await opts.inside();
    return opts.script(request, signal);
  }).ports;
}
