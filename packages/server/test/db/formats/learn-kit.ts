// oxlint-disable import/max-dependencies -- the kit gathers what every learned-formats test needs, so the tests stay small
/**
 * What the learned-formats DB tests build on (docs/learned-formats.md, D-131): a model that answers
 * with a recorded synthetic layout and notes every request, and the seams that keep these files off
 * Nett's global AI state (a gate that only asks for a model, a reservation that notes its turn).
 * Only gate.test.ts changes the global state. Synthetic data only.
 */
import type { DateOrder } from '@nett/core/formats/dates.ts';
import type { StatementLayoutOutput } from '@nett/core/formats/statement-template.ts';
import { bytesOf } from '@nett/core/formats/fixtures/statements.ts';
import { requireAiGate } from '../../../src/ai/gate.ts';
import { callCost } from '../../../src/ai/model-call.ts';
import type { AiPorts } from '../../../src/contracts-ai-model.ts';
import type { ImportResult } from '../../../src/contracts.ts';
import type { StatementLayoutRequest } from '../../../src/contracts-formats.ts';
import type { Actor } from '../../../src/db.ts';
import { aiUnavailable } from '../../../src/errors.ts';
import { FORMAT_SETTINGS } from '../../../src/formats/config.ts';
import { LEARN_DEPS, learnStatementFormat } from '../../../src/formats/learn-statement.ts';
import type { LearnDeps } from '../../../src/formats/learn-statement.ts';
import { learnOffer } from '../../../src/formats/offer.ts';
import type { LearnOffer } from '../../../src/formats/offer.ts';
import { importStatement } from '../../../src/imports.ts';
import { asUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

export { UNSUPPORTED_MESSAGE } from '../../../src/engine/import-reading.ts';
export { createBank } from '../engine/helpers.ts';
export { aiUnavailable } from '../../../src/errors.ts';

export const NOW = new Date('2026-12-09T10:00:00+05:30');
export const ACCOUNT = '1000222333';

export interface Scripted {
  ports: AiPorts;
  requests: StatementLayoutRequest[];
  /** What happened, in order: 'reserve', 'call'. */
  steps: string[];
}

export function scripted(answer: StatementLayoutOutput | Error, steps: string[] = []): Scripted {
  const requests: StatementLayoutRequest[] = [];
  return {
    requests,
    steps,
    ports: {
      model: {
        decideCategory: async () => {
          throw new Error('learning never calls the category model');
        },
        readExplanation: async () => {
          throw new Error('learning never calls the explanation model');
        },
      },
      formats: {
        learnStatementLayout: async (request) => {
          steps.push('call');
          requests.push(request);
          if (answer instanceof Error) throw answer;
          return {
            value: answer,
            usage: { model: FORMAT_SETTINGS.model, inputTokens: 900, outputTokens: 300, latencyMs: 5 },
          };
        },
        learnSmsTemplate: async () => {
          throw new Error('statement learning never calls the SMS model');
        },
      },
    },
  };
}

/** The seams: learning on, a gate that only asks for a model, a reservation that notes the order. */
export function deps(steps: string[], over: Partial<LearnDeps> = {}): LearnDeps {
  return {
    on: () => true,
    gate: async (_ctx, ports) => {
      if (ports === null) throw aiUnavailable('off');
      return ports;
    },
    reserveBudget: async () => {
      steps.push('reserve');
      return null;
    },
    settings: FORMAT_SETTINGS,
    clock: () => 0,
    buildRequest: LEARN_DEPS.buildRequest,
    ...over,
  };
}

function actor(user: TestUser): Actor {
  return { type: 'web', userId: user.userId };
}

export interface LearnRun {
  bank: string;
  /** The file as CSV text, or its bytes (an XLSX). */
  csv: string | Uint8Array;
  ports: AiPorts | null;
  deps: LearnDeps;
  relearn?: boolean;
  dateOrder?: DateOrder;
  cardOwed?: boolean;
  /** When the person learns; NOW unless a test moves the clock. */
  now?: Date;
}

export async function learn(user: TestUser, run: LearnRun): Promise<ImportResult> {
  const xlsx = typeof run.csv !== 'string';
  return learnStatementFormat(
    testSql(),
    { actor: actor(user), audit: { action: 'web.learn_statement_format' } },
    run.ports,
    {
      input: {
        fileName: xlsx ? 'statement.xlsx' : 'statement.csv',
        bytes: typeof run.csv === 'string' ? bytesOf(run.csv) : run.csv,
        mimeType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv',
        accountId: run.bank,
        via: 'test',
        now: run.now ?? NOW,
        ...(run.relearn === undefined ? {} : { relearn: run.relearn }),
        ...(run.dateOrder === undefined ? {} : { dateOrder: run.dateOrder }),
        ...(run.cardOwed === undefined ? {} : { cardOwed: run.cardOwed }),
      },
      deps: run.deps,
    },
  );
}

export interface Counts {
  calls: number;
  transactions: number;
  rows: number;
  active: number;
  rejected: number;
}

export async function counts(user: TestUser): Promise<Counts> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<Counts[]>`
      select (select count(*)::int from nett.ai_calls where kind = 'statement_format') as calls,
             (select count(*)::int from nett.transactions) as transactions,
             (select count(*)::int from nett.statement_rows) as rows,
             (select count(*)::int from nett.learned_formats where status = 'active') as active,
             (select count(*)::int from nett.learned_formats where status = 'rejected') as rejected`;
    if (row === undefined) throw new Error('no counts');
    return row;
  });
}

/** The usage the scripted model reports, priced as the AI log prices it. */
export function scriptedCost(): number {
  return callCost({ model: FORMAT_SETTINGS.model, inputTokens: 900, outputTokens: 300, latencyMs: 5 });
}

/** The seams with the real gate in place of the double. */
export function realGateDeps(steps: string[]): LearnDeps {
  return deps(steps, { gate: async (ctx, ports) => requireAiGate(ctx, ports) });
}

/** The one request the model was sent. */
export function onlyRequest(model: Scripted): StatementLayoutRequest {
  const [request, ...more] = model.requests;
  if (request === undefined || more.length > 0) {
    throw new Error(`expected one request, got ${model.requests.length}`);
  }
  return request;
}

/** A plain import, as the web's upload runs it; with the account the person chose, when they did. */
export async function importFile(user: TestUser, csv: string, accountId?: string): Promise<ImportResult> {
  return asUser(
    user,
    async (ctx) =>
      importStatement(ctx, {
        fileName: 'statement.csv',
        bytes: bytesOf(csv),
        mimeType: 'text/csv',
        via: 'test',
        ...(accountId === undefined ? {} : { accountId }),
      }),
    { now: NOW },
  );
}

/** What the person's learned layouts table keeps, oldest first. */
export async function keptTemplates(
  user: TestUser,
): Promise<{ status: string; failure: string | null; template: unknown }[]> {
  return asUser(user, async (ctx) => [
    ...(await ctx.tx<{ status: string; failure: string | null; template: unknown }[]>`
      select status, failure, template from nett.learned_formats order by created_at, id`),
  ]);
}

/** The upload's offer to learn a file, with the switch on and the gate open (the seams). */
export async function offerFor(
  user: TestUser,
  csv: string,
  ports: AiPorts | null,
): Promise<LearnOffer | null> {
  return asUser(
    user,
    async (ctx) =>
      learnOffer(
        ctx,
        ports,
        { fileName: 'statement.csv', bytes: bytesOf(csv) },
        { on: () => true, gateOpen: async () => true },
      ),
    { now: NOW, readOnly: true },
  );
}
