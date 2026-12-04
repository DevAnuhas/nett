/**
 * Plain words for every audit action the code emits (UX review S12): the activity log's headline.
 * The raw action is never shown (design review 2); the row keeps it only as a data-action attribute.
 *
 * One table. The MCP tools and scheduled jobs are typed against their registries, so a new tool or
 * job does not compile without a label; activity-labels.test.ts scans the source for every other
 * `action:` and fails when one has no label here.
 */
import type { ToolName } from '@nett/mcp/schemas.ts';
import type { JobName } from '@nett/server/platform/cron.ts';

const AGENT: Record<ToolName, string> = {
  get_balances: 'Agent read your balances',
  list_transactions: 'Agent read your transactions',
  get_spending: 'Agent read your spending',
  get_review_queue: 'Agent read your open questions',
  get_people_balances: 'Agent read who owes what',
  get_safe_to_spend: 'Agent read Safe to spend',
  get_goals: 'Agent read your goals',
  get_holdings: 'Agent read your holdings',
  get_import_status: 'Agent checked your statement imports',
  add_transaction: 'Agent added a transaction',
  resolve_question: 'Agent answered a question',
  resolve_group: 'Agent answered a group of questions',
  add_rule: 'Agent added a rule',
  undo_rule: 'Agent undid a rule',
  import_statement: 'Agent imported a statement',
  record_cash_count: 'Agent recorded a cash count',
  attach_receipt: 'Agent attached a receipt',
  settle_person: 'Agent recorded a settlement',
  set_plan: 'Agent changed your plan',
};

const SCHEDULED: Record<JobName, string> = {
  digest: 'Evening digest sent',
  cash_check: 'Weekly cash count asked',
  review_sweep: 'Daily check of your ledger',
  demo_reset: 'Demo data reset automatically',
};

const YOU: Record<string, string> = {
  answer_question: 'You answered a question',
  answer_group: 'You answered a merchant’s questions at once',
  import_statement: 'You imported a statement',
  add_person: 'You added a person',
  add_transaction: 'You added a payment',
  attach_receipt: 'You attached a receipt',
  create_account: 'You added an account',
  create_agent_token: 'You created an agent token',
  create_device: 'You added a device',
  oauth_consent: 'You connected an app',
  record_cash_count: 'You counted your cash',
  reissue_device_token: 'You gave a device a new token',
  revoke_agent_token: 'You revoked an agent token',
  revoke_device: 'You revoked a device',
  revoke_oauth_grant: 'You disconnected an app',
  set_plan: 'You changed your plan',
  start_over: 'You started over',
  settle_person: 'You recorded a settlement',
  undo_rule: 'You undid a rule',
  void_transaction: 'You voided a payment',
  update_profile: 'You updated your profile',
  push_subscribe: 'You turned on alerts on a device',
  push_unsubscribe: 'You turned off alerts on a device',
  demo_sign_in: 'Signed in to the demo',
};

function prefixed(prefix: string, labels: Record<string, string>): [string, string][] {
  return Object.entries(labels).map(([name, label]) => [`${prefix}.${name}`, label]);
}

/** Full action name ('mcp.get_balances') to its label. */
export const ACTIVITY_LABELS: Readonly<Record<string, string>> = Object.fromEntries([
  ['ingest.sms', 'Phone sent a bank SMS'],
  ['ingest.test', 'Phone sent a test alert'],
  ...prefixed('mcp', AGENT),
  ['mcp.unknown_tool', 'Agent asked for something nett does not have'],
  ...prefixed('cron', SCHEDULED),
  ...prefixed('web', YOU),
  ['workspace.reset', 'Ledger wiped: nett starts counting again'],
  ['account.delete', 'You started deleting your account: phones, agents and alerts disconnected'],
  ['account.delete_stopped', 'Deleting your account stopped before it finished'],
  ['system.backfill_question_groups', 'Open questions grouped by merchant (one-off update)'],
]);

/** The plain-words label, or null for an action this table does not know (show the raw name). */
export function activityLabel(action: string): string | null {
  return Object.hasOwn(ACTIVITY_LABELS, action) ? (ACTIVITY_LABELS[action] ?? null) : null;
}
