/**
 * Ledger fixtures for planning DB tests. They write rows the way the engine will (transactions +
 * lines, statement rows clearing lines, checkpoints) so planning can be tested on its own.
 * Synthetic data only. No module-level state: every helper takes the ctx it writes through.
 */
import type { QuestionDraft, SystemRole, TxnKind, TxnSource, TxnState } from '@nett/core/types.ts';
import type { SharedBillTemplateInput } from '../../../src/contracts.ts';
import { one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import type { NotificationInput } from '../../../src/notify.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';

export async function placeByName(ctx: Ctx, name: string): Promise<string> {
  return one(await ctx.tx<{ id: string }[]>`select id from nett.accounts where name = ${name}`, name).id;
}

/** The id of the owner's planning row with this name: a project, a goal or a shared bill. */
export async function idByName(
  ctx: Ctx,
  table: 'projects' | 'goals' | 'shared_bill_templates',
  name: string,
): Promise<string> {
  return one(
    await ctx.tx<{ id: string }[]>`select id from ${ctx.tx(`nett.${table}`)} where name = ${name}`,
    name,
  ).id;
}

export async function placeByRole(ctx: Ctx, role: SystemRole): Promise<string> {
  return one(await ctx.tx<{ id: string }[]>`select id from nett.accounts where system_role = ${role}`, role)
    .id;
}

export interface PlaceSpec {
  kind: 'bank' | 'credit_card' | 'cash' | 'wallet' | 'investment' | 'person' | 'income' | 'expense';
  name: string;
  currency?: string | null;
  isSpendable?: boolean;
}

/** Inserts a place directly (no use-case), for tests of other modules. */
export async function insertPlace(ctx: Ctx, spec: PlaceSpec): Promise<string> {
  const spendable = spec.isSpendable ?? ['bank', 'cash', 'wallet'].includes(spec.kind);
  const currency = spec.currency === undefined ? 'LKR' : spec.currency;
  return one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.accounts (kind, name, currency, is_spendable)
      values (${spec.kind}, ${spec.name}, ${currency}, ${spendable}) returning id`,
  ).id;
}

export interface TxnSpec {
  kind?: TxnKind;
  state?: TxnState;
  source?: TxnSource;
  date: string;
  description?: string;
  merchant?: string | null;
  projectId?: string | null;
  currency?: string;
  /** [placeId, amount minor] — must balance. */
  lines: [string, number][];
}

export async function postTxn(ctx: Ctx, spec: TxnSpec): Promise<string> {
  const { id } = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.transactions (kind, state, source, purchase_date, description, merchant, project_id, void_reason)
      values (${spec.kind ?? 'purchase'}, ${spec.state ?? 'estimated'}, ${spec.source ?? 'sms'}, ${spec.date},
              ${spec.description ?? 'SAMPLE STORE'}, ${spec.merchant ?? null}, ${spec.projectId ?? null},
              ${spec.state === 'void' ? 'test' : null})
      returning id`,
  );
  await ctx.tx`
    insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency, position)
    select ${id}, l.account_id, l.amount_minor, ${spec.currency ?? 'LKR'}, l.position
    from unnest(${spec.lines.map(([placeId]) => placeId)}::uuid[], ${spec.lines.map(([, amount]) => amount)}::bigint[],
                ${spec.lines.map((_, position) => position)}::smallint[]) as l(account_id, amount_minor, position)`;
  return id;
}

export interface SpendSpec {
  from: string;
  category: string;
  amount: number;
  date: string;
  projectId?: string | null;
  merchant?: string;
  kind?: TxnKind;
  state?: TxnState;
  currency?: string;
}

/** A purchase: money place pays, category receives. */
export async function spend(ctx: Ctx, spec: SpendSpec): Promise<string> {
  return postTxn(ctx, {
    kind: spec.kind ?? 'purchase',
    state: spec.state,
    date: spec.date,
    merchant: spec.merchant ?? null,
    description: spec.merchant ?? 'SAMPLE STORE',
    projectId: spec.projectId ?? null,
    currency: spec.currency,
    lines: [
      [spec.from, -spec.amount],
      [spec.category, spec.amount],
    ],
  });
}

/**
 * Simulates a reconciled statement import: clears every pending line on the place dated up to
 * `asOf` with a statement row, and records the checkpoint at the resulting cleared total.
 */
export async function reconcileUpTo(ctx: Ctx, accountId: string, asOf: string): Promise<number> {
  const fp = crypto.randomUUID();
  const original = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, storage_path, received_at, via)
      values ('statement', ${fp}, ${`${ctx.userId}/statements/${fp}.csv`}, now(), 'test') returning id`,
  ).id;
  const imp = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.statement_imports (original_id, account_id, bank_code, format, status)
      values (${original}, ${accountId}, 'testbank', 'test-v1', 'reconciled') returning id`,
  ).id;
  await ctx.tx`
    with pending as (
      select l.id as line_id, l.amount_minor, t.purchase_date,
             (row_number() over (order by t.purchase_date, l.id) - 1)::int as seq
      from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
      where l.account_id = ${accountId} and l.clear_state = 'pending' and t.state <> 'void'
        and t.purchase_date <= ${asOf}
    ), statement as (
      insert into nett.statement_rows (import_id, account_id, seq, txn_date, description, amount_minor, fingerprint, outcome)
      select ${imp}, ${accountId}, p.seq, p.purchase_date, 'ROW', p.amount_minor, ${fp} || ':' || p.line_id, 'matched'
      from pending p
      returning id, fingerprint
    )
    update nett.ledger_lines l
    set clear_state = 'cleared', statement_row_id = s.id, cleared_on = p.purchase_date
    from pending p join statement s on s.fingerprint = ${fp} || ':' || p.line_id
    where l.id = p.line_id`;
  const cleared = one(
    await ctx.tx<{ total: string }[]>`
      select coalesce(sum(l.amount_minor), 0)::text as total
      from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
      where l.account_id = ${accountId} and l.clear_state in ('cleared', 'opening') and t.state <> 'void'`,
  );
  const balance = Number(cleared.total);
  await ctx.tx`
    insert into nett.checkpoints (account_id, as_of, balance_minor, currency, import_id)
    values (${accountId}, ${asOf}, ${balance}, 'LKR', ${imp})`;
  return balance;
}

/**
 * Deliberately mistyped input, to test the use-cases' runtime validation: the MCP adapter hands
 * them unchecked JSON, so they must refuse what the static types would never allow.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- T is the type being lied about, by design
export function unchecked<T>(value: unknown): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bypassing the static type is the point of this helper
  return value as T;
}

export interface RecordedQuestion {
  id: string;
  draft: QuestionDraft;
  transactionId: string | null;
}

/** PlanningHooks that record what planning asks of other modules. Create one per describe. */
export interface Recorder {
  hooks: PlanningHooks;
  questions: RecordedQuestion[];
  notifications: NotificationInput[];
  templates: SharedBillTemplateInput[];
}

export function recordingHooks(): Recorder {
  const questions: RecordedQuestion[] = [];
  const notifications: NotificationInput[] = [];
  const templates: SharedBillTemplateInput[] = [];
  const hooks: PlanningHooks = {
    raiseQuestion: async (_ctx, draft, opts) => {
      const id = crypto.randomUUID();
      questions.push({ id, draft, transactionId: opts?.transactionId ?? null });
      return id;
    },
    enqueueNotification: async (_ctx, n) => {
      notifications.push(n);
    },
    upsertSharedBillTemplate: async (_ctx, input) => {
      templates.push(input);
      return { id: crypto.randomUUID() };
    },
  };
  return { hooks, questions, notifications, templates };
}
