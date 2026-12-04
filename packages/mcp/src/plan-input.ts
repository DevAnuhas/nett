/**
 * The full shape of set_plan input, mirroring SetPlanInput (packages/server/src/contracts.ts).
 *
 * The advertised `inputSchemas.set_plan` stays a loose object with a `section` enum, because an MCP
 * tool input schema must be a single JSON object type (a discriminated union is `oneOf`). Calls are
 * validated against this strict union before they reach the use-case, so a misspelt field is an
 * error the agent can fix, not a silently ignored key.
 */
import { z } from 'zod';
import type { SetPlanInput } from '@nett/server/contracts.ts';

/** Lower-cased, as MCP's shared `uuid` (schemas.ts): an upper-case UUID finds the same row (review-21). */
const uuid = z.uuid().transform((value) => value.toLowerCase());
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, 'YYYY-MM-DD');
const currency = z.string().regex(/^[A-Z]{3}$/u, 'ISO 4217, e.g. LKR');
const minor = z.number().int().refine(Number.isSafeInteger, 'safe integer');
const nonNegative = minor.refine((n) => n >= 0, 'non-negative');
const shares = z
  .array(z.strictObject({ personId: uuid, weight: z.number().int().min(1) }))
  .min(1)
  .max(12);

const sharedBillTemplate = z.strictObject({
  id: uuid.optional(),
  name: z.string().min(1).max(80),
  matchPattern: z.string().min(2).max(120),
  accountId: uuid.nullable().optional(),
  myCategoryId: uuid,
  myWeight: z.number().int().min(0),
  shares,
  active: z.boolean().optional(),
});

const goal = z.strictObject({
  id: uuid.optional(),
  name: z.string().min(1).max(80),
  currency: currency.optional(),
  targetMode: z.enum(['fixed', 'per_unit']),
  targetMinor: nonNegative.optional(),
  unitLabel: z.string().min(1).max(40).optional(),
  unitPriceMinor: nonNegative.optional(),
  quantityMilli: z.number().int().min(1).optional(),
  depositBps: z.number().int().min(1).max(10_000).nullable().optional(),
  fundingAccountIds: z.array(uuid).max(20).optional(),
  fundingHoldingIds: z.array(uuid).max(20).optional(),
  targetDate: date.nullable().optional(),
  archived: z.boolean().optional(),
});

const holding = z.strictObject({
  id: uuid.optional(),
  accountId: uuid.optional(),
  kind: z.enum(['mmf', 'fixed_deposit', 'manual_asset']),
  name: z.string().min(1).max(80),
  currency: currency.optional(),
  unitsMicro: nonNegative.optional(),
  principalMinor: nonNegative.optional(),
  rateBps: z.number().int().min(0).max(100_000).optional(),
  startDate: date.optional(),
  maturityDate: date.optional(),
  reminderDays: z.number().int().min(0).max(365).optional(),
  manualValueMinor: nonNegative.optional(),
  valuedOn: date.optional(),
  closed: z.boolean().optional(),
});

export const setPlanInput = z.discriminatedUnion('section', [
  z.strictObject({
    section: z.literal('savings'),
    mode: z.enum(['none', 'fixed', 'percent']),
    value: nonNegative,
    fromAccountId: uuid.optional(),
    toAccountId: uuid.optional(),
  }),
  z.strictObject({ section: z.literal('reserved'), amountMinor: nonNegative }),
  z.strictObject({
    section: z.literal('income'),
    accountId: uuid.optional(),
    name: z.string().min(1).max(80).optional(),
    isSalary: z.boolean(),
    payerPattern: z.string().min(2).max(120).nullable().optional(),
    expectedMinor: nonNegative.nullable().optional(),
    expectedDay: z.number().int().min(1).max(31).nullable().optional(),
  }),
  z.strictObject({
    section: z.literal('cap'),
    categoryId: uuid,
    capMinor: minor.refine((n) => n > 0, 'positive').nullable(),
  }),
  z.strictObject({ section: z.literal('shared_bill'), template: sharedBillTemplate }),
  z.strictObject({ section: z.literal('goal'), goal }),
  z.strictObject({ section: z.literal('holding'), holding }),
  z.strictObject({
    section: z.literal('holding_price'),
    holdingId: uuid,
    priceMicro: minor.refine((n) => n > 0, 'positive'),
    asOf: date,
    source: z.enum(['manual', 'agent', 'fetched']).default('agent'),
  }),
  z.strictObject({
    section: z.literal('project'),
    project: z.strictObject({
      id: uuid.optional(),
      name: z.string().min(1).max(80),
      budgetMinor: nonNegative.nullable().optional(),
      status: z.enum(['active', 'done', 'archived']).optional(),
    }),
  }),
  z.strictObject({
    section: z.literal('savings_decision'),
    cycleId: uuid,
    decision: z.enum(['confirm', 'skip']),
    amountMinor: nonNegative.optional(),
  }),
]) satisfies z.ZodType<SetPlanInput>;
