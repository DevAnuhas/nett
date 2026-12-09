/**
 * The AI gate (docs/ai.md §8, §9, §11, D-117, D-121): the one check every AI call passes before it
 * calls the model. Phase B2 (Explain, Answer) and B3 (the category jobs) call `requireAiGate` or
 * `checkAiGate`; nothing calls OpenAI without it.
 *
 * AI runs for a person only when all of these hold, checked in this order (the person's own
 * choices first, then Nett's):
 *   1. their switch is on (`profiles.ai_enabled`);
 *   2. their consent counts (`consentCounts`: it names the current disclosure, or there is none while
 *      people who signed up before AI need no notice; the profile's `aiConsented` is the same rule);
 *   3. the account is not the demo workspace (interim, AI_POLICY.aiInDemo);
 *   4. when the runtime enforces the subscription (`AiPorts.requireSubscription`), the person has
 *      access (docs/billing.md §4, D-173: the AI pauses without one, so a lapsed account costs nothing);
 *   5. a model is configured (the runtime passed `AiPorts`: it has an OPENAI_API_KEY);
 *   6. Nett's global switch is on and today's spend is under the cap (`nett.ai_gate()`).
 * The first that fails is the answer: `off` with its cause, or `cap` for the last. The cause is for
 * tests, logs and the admin panel's counts; the person is told only the reason (`aiUnavailable`).
 */
import { ENTITLEMENT, accessFrom } from '@nett/core/billing.ts';
import type { BillingEnvironment, BillingStore, PeriodType } from '@nett/core/billing.ts';
import type { AiPorts } from '../contracts-ai-model.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { aiUnavailable } from '../errors.ts';
import type { NettError } from '../errors.ts';
import { AI_POLICY } from './config.ts';
import type { AiPolicy } from './config.ts';
import { consentCounts } from './consent.ts';

/** What `nett.ai_gate()` says about Nett as a whole: on, switched off by an admin, or capped. */
export type AiGlobalState = 'on' | 'off' | 'cap';

/** Everything the gate decides from, as read in one query. */
export interface AiGateFacts {
  aiEnabled: boolean;
  consentVersion: string | null;
  isDemo: boolean;
  /** The runtime has a model to call (OPENAI_API_KEY is set, so it built `AiPorts`). */
  modelConfigured: boolean;
  global: AiGlobalState;
  /** The runtime enforces the subscription (D-173). Absent: it does not. */
  billingEnforced?: boolean;
  /** The person has access (billing.md §4); read only when enforced. */
  hasAccess?: boolean;
}

export type AiGatePolicy = Pick<AiPolicy, 'disclosureVersion' | 'existingPeopleNeedNotice' | 'aiInDemo'>;

/** Why the gate answered `off`. */
export type AiOffCause = 'switch' | 'consent' | 'demo' | 'subscription' | 'no_model' | 'global';

export type AiGateRefusal =
  | { enabled: false; reason: 'off'; cause: AiOffCause }
  | { enabled: false; reason: 'cap'; cause: 'cap' };

export type AiGateAnswer = { enabled: true } | AiGateRefusal;

function off(cause: AiOffCause): AiGateRefusal {
  return { enabled: false, reason: 'off', cause };
}

/** The gate's answer from its facts, in the order the module comment gives. Pure. */
export function decideAiGate(facts: AiGateFacts, policy: AiGatePolicy): AiGateAnswer {
  if (!facts.aiEnabled) return off('switch');
  if (!consentCounts(facts.consentVersion, policy)) return off('consent');
  if (facts.isDemo && !policy.aiInDemo) return off('demo');
  if (facts.billingEnforced === true && facts.hasAccess !== true) return off('subscription');
  if (!facts.modelConfigured) return off('no_model');
  if (facts.global === 'off') return off('global');
  if (facts.global === 'cap') return { enabled: false, reason: 'cap', cause: 'cap' };
  return { enabled: true };
}

/** The error a refusal raises: `ai_unavailable` with the reason only (never the cause). */
export function aiGateError(refusal: AiGateRefusal): NettError {
  return aiUnavailable(refusal.reason);
}

function globalState(value: string | null): AiGlobalState {
  if (value === null) return 'on';
  if (value === 'off' || value === 'cap') return value;
  throw new TypeError(`nett.ai_gate() answered an unknown state: ${value}`);
}

interface GateRow {
  ai_enabled: boolean;
  ai_consent_version: string | null;
  is_demo: boolean;
  global: string | null;
  active: boolean | null;
  period_type: PeriodType | null;
  store: BillingStore | null;
  environment: BillingEnvironment | null;
  expires_at: Date | null;
  will_renew: boolean | null;
  billing_issue_at: Date | null;
  refreshed_at: Date | null;
}

/** Whether the person has access, from the same row billing.readAccess reads (D-173). */
function hasAccess(row: GateRow, now: Date): boolean {
  const entitlement =
    row.active === null ||
    row.period_type === null ||
    row.store === null ||
    row.environment === null ||
    row.will_renew === null ||
    row.refreshed_at === null
      ? null
      : {
          active: row.active,
          periodType: row.period_type,
          store: row.store,
          environment: row.environment,
          productId: null,
          expiresAt: row.expires_at,
          willRenew: row.will_renew,
          billingIssueAt: row.billing_issue_at,
          refreshedAt: row.refreshed_at,
        };
  return accessFrom(entitlement, { isDemo: row.is_demo, now }).hasAccess;
}

/**
 * The gate for the signed-in owner. `ports` is null when the runtime has no model (no
 * OPENAI_API_KEY). One query: the profile through RLS and Nett's state through `nett.ai_gate()`,
 * which only reads, so it works in a read-only transaction too.
 */
export async function checkAiGate(
  ctx: Ctx,
  ports: AiPorts | null,
  policy: AiGatePolicy = AI_POLICY,
): Promise<AiGateAnswer> {
  const rows = await ctx.tx<GateRow[]>`
    select p.ai_enabled, p.ai_consent_version, p.is_demo, nett.ai_gate() as global,
           e.active, e.period_type, e.store, e.environment, e.expires_at, e.will_renew,
           e.billing_issue_at, e.refreshed_at
    from nett.profiles p
    left join nett.entitlements e on e.owner_id = p.owner_id and e.entitlement = ${ENTITLEMENT}
    where p.owner_id = ${ctx.userId}`;
  const row = one(rows, 'profile');
  const billingEnforced = ports?.requireSubscription === true;
  return decideAiGate(
    {
      aiEnabled: row.ai_enabled,
      consentVersion: row.ai_consent_version,
      isDemo: row.is_demo,
      modelConfigured: ports !== null,
      global: globalState(row.global),
      ...(billingEnforced ? { billingEnforced, hasAccess: hasAccess(row, ctx.now) } : {}),
    },
    policy,
  );
}

/** The ports to call the model with, or `ai_unavailable` with the gate's reason. */
export async function requireAiGate(
  ctx: Ctx,
  ports: AiPorts | null,
  policy: AiGatePolicy = AI_POLICY,
): Promise<AiPorts> {
  const answer = await checkAiGate(ctx, ports, policy);
  if (!answer.enabled) throw aiGateError(answer);
  // decideAiGate already answered no_model for null ports; this narrows the type.
  if (ports === null) throw aiGateError(off('no_model'));
  return ports;
}
