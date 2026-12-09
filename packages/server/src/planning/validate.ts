/**
 * In-depth validation for planning and account inputs. The MCP adapter passes set_plan through a
 * loose object, so these schemas are the real gate: strict (unknown keys are refused, which catches
 * typos like `amount` for `amountMinor`), integer minor units only, real calendar dates.
 */
import { z } from 'zod';
import { isIsoDate, normalizePattern } from '@nett/core/planning/index.ts';
import { institutionByCode, institutionFitsPlace, institutionKindsFor } from '@nett/core/institutions.ts';
import type { InstitutionKind } from '@nett/core/institutions.ts';
import { isCurrency } from '@nett/core/money.ts';
import type { AccountKind } from '@nett/core/types.ts';
import { NettError } from '../errors.ts';

const id = z.uuid();
const int = z.number().int().refine(Number.isSafeInteger, 'must be a safe integer');
const minor = int;
const positiveMinor = int.refine((n) => n > 0, 'must be more than 0');
const nonNegativeMinor = int.refine((n) => n >= 0, 'must not be negative');
const date = z.string().refine(isIsoDate, 'must be a YYYY-MM-DD date');
const currency = z.string().refine(isCurrency, 'must be an ISO 4217 code such as LKR');
const name = z.string().trim().min(1, 'is required').max(80);
const bps = (min: number, max: number) => z.number().int().min(min).max(max);
const pattern = (min: number, max: number) =>
  z
    .string()
    .transform(normalizePattern)
    .refine((s) => s.length >= min && s.length <= max, `must be ${min}-${max} characters`);
const distinctIds = z
  .array(id)
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, 'must not repeat an id');

export const ALIAS_KINDS = ['card_last4', 'account_number', 'account_suffix', 'payee_pattern'] as const;

export const aliasSchema = z.strictObject({
  kind: z.enum(ALIAS_KINDS),
  value: z.string().min(1).max(80),
});

/** An institution code (packages/core/src/institutions.ts); the registry check is assertInstitution. */
const institutionCode = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{1,30}$/u, 'must be a bank or wallet code such as combank');

export const createAccountSchema = z.strictObject({
  kind: z.enum(['bank', 'credit_card', 'cash', 'wallet', 'investment', 'person', 'income', 'expense']),
  name,
  currency: currency.optional(),
  bankCode: institutionCode.optional(),
  numberMasked: z.string().trim().min(1).max(40).optional(),
  isSpendable: z.boolean().optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  aliases: z.array(aliasSchema).max(10).optional(),
  startingBalanceMinor: minor.optional(),
});

export const updateAccountSchema = z.strictObject({
  name: name.optional(),
  bankCode: institutionCode.optional(),
  icon: z.string().trim().min(1).max(40).optional(),
  isSpendable: z.boolean().optional(),
  numberMasked: z.string().trim().min(1).max(40).optional(),
});

const goalSchema = z.strictObject({
  id: id.optional(),
  name,
  currency: currency.optional(),
  targetMode: z.enum(['fixed', 'per_unit']),
  targetMinor: positiveMinor.optional(),
  unitLabel: z.string().trim().min(1).max(20).optional(),
  unitPriceMinor: positiveMinor.optional(),
  quantityMilli: positiveMinor.optional(),
  depositBps: bps(1, 10_000).nullable().optional(),
  fundingAccountIds: distinctIds.optional(),
  fundingHoldingIds: distinctIds.optional(),
  targetDate: date.nullable().optional(),
  archived: z.boolean().optional(),
});

const holdingSchema = z.strictObject({
  id: id.optional(),
  accountId: id.optional(),
  kind: z.enum(['mmf', 'fixed_deposit', 'manual_asset']),
  name,
  currency: currency.optional(),
  unitsMicro: nonNegativeMinor.optional(),
  principalMinor: positiveMinor.optional(),
  rateBps: bps(0, 100_000).optional(),
  startDate: date.optional(),
  maturityDate: date.optional(),
  reminderDays: z.number().int().min(0).max(365).optional(),
  manualValueMinor: nonNegativeMinor.optional(),
  valuedOn: date.optional(),
  closed: z.boolean().optional(),
});

const sharedBillSchema = z
  .strictObject({
    id: id.optional(),
    name,
    matchPattern: pattern(2, 120),
    accountId: id.nullable().optional(),
    myCategoryId: id,
    myWeight: z.number().int().min(0).max(1000),
    shares: z
      .array(z.strictObject({ personId: id, weight: z.number().int().min(1).max(1000) }))
      .min(1)
      .max(12),
    active: z.boolean().optional(),
  })
  .refine((t) => new Set(t.shares.map((s) => s.personId)).size === t.shares.length, {
    message: 'a person appears twice in the shares',
    path: ['shares'],
  });

export const setPlanSchema = z.discriminatedUnion('section', [
  z
    .strictObject({
      section: z.literal('savings'),
      mode: z.enum(['none', 'fixed', 'percent']),
      value: nonNegativeMinor,
      fromAccountId: id.optional(),
      toAccountId: id.optional(),
    })
    .refine((s) => s.mode !== 'percent' || (s.value >= 1 && s.value <= 10_000), {
      message: 'a percentage is 1-10000 basis points (100 = 1%)',
      path: ['value'],
    })
    .refine((s) => s.mode !== 'fixed' || s.value > 0, { message: 'must be more than 0', path: ['value'] }),
  z.strictObject({ section: z.literal('reserved'), amountMinor: nonNegativeMinor }),
  z
    .strictObject({
      section: z.literal('income'),
      accountId: id.optional(),
      name: name.optional(),
      isSalary: z.boolean(),
      payerPattern: pattern(2, 80).nullable().optional(),
      expectedMinor: positiveMinor.nullable().optional(),
      expectedDay: z.number().int().min(1).max(31).nullable().optional(),
    })
    .refine((s) => s.accountId !== undefined || s.name !== undefined, {
      message: 'give the income source (accountId) or a name for a new one',
      path: ['accountId'],
    }),
  z.strictObject({ section: z.literal('cap'), categoryId: id, capMinor: positiveMinor.nullable() }),
  z.strictObject({ section: z.literal('shared_bill'), template: sharedBillSchema }),
  z.strictObject({ section: z.literal('goal'), goal: goalSchema }),
  z.strictObject({ section: z.literal('holding'), holding: holdingSchema }),
  z.strictObject({
    section: z.literal('holding_price'),
    holdingId: id,
    priceMicro: positiveMinor,
    asOf: date,
    source: z.enum(['manual', 'agent', 'fetched']).optional(),
  }),
  z.strictObject({
    section: z.literal('project'),
    project: z.strictObject({
      id: id.optional(),
      name,
      budgetMinor: nonNegativeMinor.nullable().optional(),
      status: z.enum(['active', 'done', 'archived']).optional(),
    }),
  }),
  z.strictObject({
    section: z.literal('savings_decision'),
    cycleId: id,
    decision: z.enum(['confirm', 'skip']),
    amountMinor: positiveMinor.optional(),
    confirmNotDuplicate: z.boolean().optional(),
  }),
]);

export type ValidSetPlan = z.infer<typeof setPlanSchema>;
export type ValidGoal = z.infer<typeof goalSchema>;
export type ValidHolding = z.infer<typeof holdingSchema>;
export type ValidCreateAccount = z.infer<typeof createAccountSchema>;

/** Parses or throws NettError('invalid_input') with every problem in one plain message. */
export function parseInput<T>(schema: z.ZodType<T>, input: unknown, what: string): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => {
    const where = issue.path.length > 0 ? issue.path.join('.') : what;
    return `${where}: ${issue.message}`;
  });
  throw new NettError('invalid_input', `Invalid ${what}. ${problems.join('; ')}`, {
    issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  });
}

/** What each institution kind is ("Visa is a card network") and what a place needs of it. */
const INSTITUTION_WORDS: Readonly<Record<InstitutionKind, { is: string; needed: string }>> = {
  bank: { is: 'a bank', needed: 'bank' },
  card: { is: 'a card network', needed: 'card network' },
  wallet: { is: 'a wallet', needed: 'wallet provider' },
};

/**
 * bank_code must be a listed institution of a kind the place can belong to (contracts §B, D-130): a
 * bank on accounts and cards, a provider on wallets. A card network is refused everywhere for now.
 */
export function assertInstitution(kind: AccountKind, bankCode: string | undefined): void {
  if (bankCode === undefined) return;
  const fits = institutionKindsFor(kind);
  if (fits.length === 0) {
    throw new NettError(
      'invalid_input',
      'Only bank accounts, credit cards and wallets have a bank or provider',
    );
  }
  const institution = institutionByCode(bankCode);
  if (institution === null) {
    throw new NettError('invalid_input', `Unknown bank or wallet: ${bankCode}`);
  }
  if (!institutionFitsPlace(kind, bankCode)) {
    const needed = fits.map((k) => INSTITUTION_WORDS[k].needed).join(' or ');
    throw new NettError(
      'invalid_input',
      `${institution.name} is ${INSTITUTION_WORDS[institution.kind].is}, not a ${needed}`,
    );
  }
}
