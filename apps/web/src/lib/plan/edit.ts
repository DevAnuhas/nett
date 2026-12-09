/**
 * Plan forms that add or edit (parity with the iPhone app, owner 4 Dec: "Plan editing, web too"):
 * what each form starts from, its outcome-named button, its toast, and the `setPlan` input it
 * sends. The words and the edit semantics are the app's (`PlanDrafts.swift`): an edit sends the
 * row's id and whatever the server would otherwise reset (a shared bill's paying account and
 * whether it is on); a cleared optional field sends null. Null when the form is not ready. Pure.
 */
import { normalizePattern } from '@nett/core/planning/index.ts';
import type { GoalInput, GoalView, PlanView, SetPlanInput } from '@nett/server/contracts.ts';
import { addDays } from '@/lib/format/dates';
import { QUANTITY, scaledField } from './decimal';
import { formatBps, formatMilli, ordinal, parsePercent } from './format';

type Income = PlanView['incomeProfiles'][number];
type Project = PlanView['projects'][number];
type SharedBill = PlanView['sharedBills'][number];
export type ProjectStatus = 'active' | 'done' | 'archived';

const MAX_NAME = 80;

function trimmed(text: string): string {
  return text.trim();
}

function nameOk(name: string): boolean {
  const t = trimmed(name);
  return t !== '' && t.length <= MAX_NAME;
}

/** 'Add Roof repair', or 'Add project' before a name; 'Save changes' when editing (the app's). */
export function addOrSaveLabel(thing: string, name: string, editing: boolean): string {
  if (editing) return 'Save changes';
  const t = trimmed(name);
  return t === '' ? `Add ${thing}` : `Add ${t}`;
}

/** 'Added Roof repair' / 'Saved Roof repair'. */
export function addedOrSaved(name: string, editing: boolean): string {
  return `${editing ? 'Saved' : 'Added'} ${trimmed(name)}`;
}

// ------------------------------------------------------------------------------------------
// Income
// ------------------------------------------------------------------------------------------

export interface IncomeFields {
  name: string;
  isSalary: boolean;
  /** Part of the statement description, as typed; empty for none. */
  payer: string;
  expectedMinor: number | null;
  /** 1-31, or null when it varies. */
  expectedDay: number | null;
}

/** A new income is a salary (the app's default); an existing one starts from what it has. */
export function incomeFields(income: Income | null): IncomeFields {
  return {
    name: income?.name ?? '',
    isSalary: income?.isSalary ?? true,
    payer: income?.payerPattern ?? '',
    expectedMinor: income?.expected?.minor ?? null,
    expectedDay: income?.expectedDay ?? null,
  };
}

/** 'Add Salary' / 'Add income'; editing, 'Save Salary' / 'Save income'. */
export function incomeSaveLabel(name: string, editing: boolean): string {
  const t = trimmed(name);
  const verb = editing ? 'Save' : 'Add';
  return t === '' ? `${verb} income` : `${verb} ${t}`;
}

/** The payer's problem, in the app's words, or null when it is empty or fine. */
export function payerProblem(payer: string): string | null {
  const pattern = normalizePattern(payer);
  if (pattern === '' || (pattern.length >= 2 && pattern.length <= 80)) return null;
  return 'The payer is 2 to 80 characters of the statement description.';
}

export function incomeInput(fields: IncomeFields, income: Income | null): SetPlanInput | null {
  if (!nameOk(fields.name) || payerProblem(fields.payer) !== null) return null;
  const pattern = normalizePattern(fields.payer);
  return {
    section: 'income',
    ...(income === null ? {} : { accountId: income.accountId }),
    name: trimmed(fields.name),
    isSalary: fields.isSalary,
    payerPattern: pattern === '' ? null : pattern,
    expectedMinor: fields.expectedMinor !== null && fields.expectedMinor > 0 ? fields.expectedMinor : null,
    expectedDay: fields.expectedDay,
  };
}

/** "Expected day": Varies, then The 1st to The 31st. */
export const EXPECTED_DAY_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'varies', label: 'Varies' },
  ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `The ${ordinal(i + 1)}` })),
];

export function expectedDayValue(day: number | null): string {
  return day === null ? 'varies' : String(day);
}

export function parseExpectedDay(value: string): number | null {
  const day = Number(value);
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
}

// ------------------------------------------------------------------------------------------
// Goals
// ------------------------------------------------------------------------------------------

export interface GoalFields {
  name: string;
  mode: GoalInput['targetMode'];
  targetMinor: number | null;
  unitLabel: string;
  unitPriceMinor: number | null;
  /** How many units, as typed: '15', '2.5'. */
  quantity: string;
  /** A deposit share as typed ('25'); empty for the whole price. */
  deposit: string;
  hasTargetDate: boolean;
  targetDate: string;
}

/** A new goal: a fixed amount, no deposit share, and "Reach it by" a year (365 days) from today. */
function newGoalFields(today: string): GoalFields {
  return {
    name: '',
    mode: 'fixed',
    targetMinor: null,
    unitLabel: '',
    unitPriceMinor: null,
    quantity: '',
    deposit: '',
    hasTargetDate: false,
    targetDate: addDays(today, 365),
  };
}

/** A per-unit goal is one with a unit price and a quantity (GoalView has no mode of its own). */
export function goalFields(goal: GoalView | null, today: string): GoalFields {
  if (goal === null) return newGoalFields(today);
  const perUnit = goal.unitPrice !== null && goal.quantityMilli !== null;
  return {
    name: goal.name,
    mode: perUnit ? 'per_unit' : 'fixed',
    targetMinor: perUnit ? null : goal.fullPrice.minor,
    unitLabel: goal.unitLabel ?? '',
    unitPriceMinor: goal.unitPrice?.minor ?? null,
    quantity: goal.quantityMilli === null ? '' : formatMilli(goal.quantityMilli),
    deposit: goal.depositBps === null ? '' : formatBps(goal.depositBps).replace('%', ''),
    hasTargetDate: goal.targetDate !== null,
    targetDate: goal.targetDate ?? addDays(today, 365),
  };
}

/** A typed deposit share in basis points; null for none; undefined when it is not a percent. */
export function depositBps(deposit: string): number | null | undefined {
  if (trimmed(deposit) === '') return null;
  const bps = parsePercent(deposit);
  return bps === null || bps < 1 ? undefined : bps;
}

function goalTarget(fields: GoalFields): Partial<GoalInput> | null {
  if (fields.mode === 'fixed') {
    return fields.targetMinor !== null && fields.targetMinor > 0 ? { targetMinor: fields.targetMinor } : null;
  }
  const unit = trimmed(fields.unitLabel);
  const quantityMilli = scaledField(fields.quantity, QUANTITY).value;
  if (unit === '' || unit.length > 20 || quantityMilli === null || quantityMilli <= 0) return null;
  if (fields.unitPriceMinor === null || fields.unitPriceMinor <= 0) return null;
  return { unitLabel: unit, unitPriceMinor: fields.unitPriceMinor, quantityMilli };
}

export function goalInput(fields: GoalFields, goal: GoalView | null): SetPlanInput | null {
  const deposit = depositBps(fields.deposit);
  const target = goalTarget(fields);
  if (!nameOk(fields.name) || deposit === undefined || target === null) return null;
  return {
    section: 'goal',
    goal: {
      ...(goal === null ? {} : { id: goal.id, currency: goal.fullPrice.currency }),
      name: trimmed(fields.name),
      targetMode: fields.mode,
      ...target,
      depositBps: deposit,
      targetDate: fields.hasTargetDate ? fields.targetDate : null,
    },
  };
}

// ------------------------------------------------------------------------------------------
// Projects
// ------------------------------------------------------------------------------------------

export const PROJECT_STATUSES: readonly { value: ProjectStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'done', label: 'Done' },
  { value: 'archived', label: 'Archived' },
];

/** The server's status as one the form offers; anything else reads as Active. */
export function projectStatus(status: string): ProjectStatus {
  return PROJECT_STATUSES.find((s) => s.value === status)?.value ?? 'active';
}

/** ' · Done' after the budget line for a project that is not active (the app's row). */
export function projectStatusSuffix(status: string): string {
  const known = projectStatus(status);
  return known === 'active' ? '' : ` · ${PROJECT_STATUSES.find((s) => s.value === known)?.label ?? ''}`;
}

export interface ProjectFields {
  name: string;
  /** Empty: no budget. */
  budgetMinor: number | null;
  status: ProjectStatus;
}

export function projectFields(project: Project | null): ProjectFields {
  return {
    name: project?.name ?? '',
    budgetMinor: project?.budget?.minor ?? null,
    status: project === null ? 'active' : projectStatus(project.status),
  };
}

/** A new project is always Active; the status is an edit's. */
export function projectInput(fields: ProjectFields, project: Project | null): SetPlanInput | null {
  if (!nameOk(fields.name)) return null;
  const name = trimmed(fields.name);
  if (project === null) return { section: 'project', project: { name, budgetMinor: fields.budgetMinor } };
  return {
    section: 'project',
    project: { id: project.id, name, budgetMinor: fields.budgetMinor, status: fields.status },
  };
}

// ------------------------------------------------------------------------------------------
// Shared bills
// ------------------------------------------------------------------------------------------

export const ME = 'me';
export const MAX_WEIGHT = 99;

export interface SharedBillFields {
  name: string;
  pattern: string;
  categoryId: string | null;
  /** Weight per person id, and `ME` for yours; 0 leaves someone out. */
  weights: Record<string, number>;
}

/** A new bill splits evenly with everyone; an existing one keeps its weights (0 for the rest). */
export function sharedBillFields(
  bill: SharedBill | null,
  people: readonly { id: string }[],
): SharedBillFields {
  const shares = new Map(bill?.shares.map((s) => [s.personId, s.weight]));
  return {
    name: bill?.name ?? '',
    pattern: bill?.matchPattern ?? '',
    categoryId: bill?.myCategoryId ?? null,
    weights: Object.fromEntries([
      [ME, bill?.myWeight ?? 1],
      ...people.map((p) => [p.id, bill === null ? 1 : (shares.get(p.id) ?? 0)] as const),
    ]),
  };
}

function weightOk(weight: number): boolean {
  return Number.isInteger(weight) && weight >= 0 && weight <= MAX_WEIGHT;
}

/** The app's words when a share the form edits is not a whole number from 0 to 99. */
export const SHARES_PROBLEM = `Shares are whole numbers from 0 to ${MAX_WEIGHT}.`;

/** SHARES_PROBLEM when a weight the form shows is out of range (an agent may set up to 1000). */
export function sharesProblem(fields: SharedBillFields, people: readonly { id: string }[]): string | null {
  const shown = [fields.weights[ME] ?? 1, ...people.map((p) => fields.weights[p.id] ?? 0)];
  return shown.every((w) => weightOk(w)) ? null : SHARES_PROBLEM;
}

/**
 * The bill's shares after the edit, in the bill's own order: a listed person's weight from the form
 * (0 leaves them out), anyone the form does not list unchanged (archived since: the picker leaves
 * them out, but the engine still splits to them, so an edit must not drop them), then the people
 * the form adds.
 */
export function editedShares(
  fields: SharedBillFields,
  people: readonly { id: string }[],
  bill: SharedBill | null,
): { personId: string; weight: number }[] {
  const listed = new Set(people.map((p) => p.id));
  const existing = bill?.shares ?? [];
  const inBill = new Set(existing.map((s) => s.personId));
  const kept = existing.map((s) => ({
    personId: s.personId,
    weight: listed.has(s.personId) ? (fields.weights[s.personId] ?? 0) : s.weight,
  }));
  const added = people
    .filter((p) => !inBill.has(p.id))
    .map((p) => ({ personId: p.id, weight: fields.weights[p.id] ?? 0 }));
  return [...kept, ...added].filter((s) => s.weight > 0);
}

export function sharedBillInput(
  fields: SharedBillFields,
  people: readonly { id: string }[],
  bill: SharedBill | null,
): SetPlanInput | null {
  const pattern = normalizePattern(fields.pattern);
  const myWeight = fields.weights[ME] ?? 1;
  const shares = editedShares(fields, people, bill);
  const ready =
    nameOk(fields.name) &&
    pattern.length >= 2 &&
    pattern.length <= 120 &&
    fields.categoryId !== null &&
    sharesProblem(fields, people) === null &&
    shares.length > 0;
  if (!ready || fields.categoryId === null) return null;
  return {
    section: 'shared_bill',
    template: {
      // An edit resends the paying account and whether it is on: the server resets what is left out.
      ...(bill === null
        ? {}
        : { id: bill.id, accountId: bill.accountId ?? null, active: bill.active ?? true }),
      name: trimmed(fields.name),
      matchPattern: pattern,
      myCategoryId: fields.categoryId,
      myWeight,
      shares,
    },
  };
}
