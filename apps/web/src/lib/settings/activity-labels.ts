/**
 * Plain words for every audit action the code emits: the activity log's headline.
 * The raw action is never shown (D-045); the row keeps it only as a data-action attribute.
 *
 * One table. The MCP tools and scheduled jobs are typed against their registries, so a new tool or
 * job does not compile without a label; activity-labels.test.ts scans the source for every other
 * `action:` (and every write of the app API's route table) and fails when one has no label here.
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
  list_memory: 'Agent read what Nett remembers',
  add_transaction: 'Agent added a transaction',
  resolve_question: 'Agent answered a question',
  resolve_group: 'Agent answered a group of questions',
  add_rule: 'Agent added a rule',
  undo_rule: 'Agent undid a rule',
  import_statement: 'Agent imported a statement',
  preview_bank_feed: 'Agent previewed bank feed observations',
  apply_bank_feed: 'Agent reconciled bank feed observations',
  get_bank_feed_status: 'Agent checked a bank feed batch',
  record_cash_count: 'Agent recorded a cash count',
  attach_receipt: 'Agent attached a receipt',
  settle_person: 'Agent recorded a settlement',
  set_plan: 'Agent changed your plan',
  explain_question: 'Agent asked Nett to work out a payment from words it sent',
  answer_proposal: 'Agent answered Nett’s question about a payment',
  confirm_proposal: 'Agent confirmed what Nett worked out',
  undo_proposal: 'Agent undid what Nett worked out',
  remember_proposal: 'Agent asked Nett to remember something about a payment',
};

/**
 * "Something else" (docs/ai.md §5): the person explains a payment in their own words, from the web
 * or the iPhone app. One set of words for both, as the app's own activity screen mirrors them.
 */
const SOMETHING_ELSE: Record<string, string> = {
  explain_question: 'You asked Nett to work out a payment from your words',
  answer_proposal: 'You answered Nett’s question about a payment',
  confirm_proposal: 'You confirmed what Nett worked out',
  undo_proposal: 'You undid what Nett worked out',
  remember_proposal: 'You asked Nett to remember something about a payment',
};

/** What Nett remembers, changed or deleted by the person (web or iPhone app). */
const MEMORY: Record<string, string> = {
  update_memory_fact: 'You changed something Nett remembers',
  delete_memory_fact: 'You deleted something Nett remembers',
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
  learn_statement_format: 'You asked Nett to learn a statement layout',
  learn_sms_format: 'You asked Nett to learn a bank message’s wording',
  bind_sms_sender: 'You added a bank’s SMS sender',
  unbind_sms_sender: 'You removed a bank’s SMS sender',
  add_person: 'You added a person',
  add_transaction: 'You added a payment',
  attach_receipt: 'You attached a receipt',
  create_account: 'You added an account',
  // The spending-money switch in Settings (D-129); the iPhone app's words for app.update_account.
  update_account: 'You changed an account',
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

/**
 * The iPhone app's API (packages/app-api: its writes audit as app.<route name>), in the words the
 * app's own activity screen uses (NettKit ActivityLabels), so both read the same.
 */
const IPHONE: Record<string, string> = {
  bind_sms_sender: 'You added a bank’s SMS sender',
  unbind_sms_sender: 'You removed a bank’s SMS sender',
  update_profile: 'You updated your profile',
  create_account: 'You added an account',
  update_account: 'You changed an account',
  archive_account: 'You archived an account',
  add_alias: 'You added a name for an account',
  add_transaction: 'You added a payment',
  edit_transaction: 'You changed a transaction',
  void_transaction: 'You removed a transaction',
  refile_transaction: 'You changed a payment’s category',
  resolve_question: 'You answered a question',
  resolve_group: 'You answered a merchant’s questions at once',
  dismiss_question: 'You dismissed a question',
  undo_rule: 'You undid a rule',
  import_statement: 'You imported a statement',
  learn_statement_format: 'You asked Nett to learn a statement layout',
  attach_receipt: 'You attached a receipt',
  record_cash_count: 'You counted your cash',
  settle_person: 'You recorded a settlement',
  set_plan: 'You changed your plan',
  create_device: 'You added a device',
  revoke_device: 'You revoked a device',
  register_push: 'You turned on alerts on a device',
  unregister_push: 'You turned off alerts on a device',
  create_agent_token: 'You created an agent token',
  revoke_agent_token: 'You revoked an agent token',
  revoke_grant: 'You disconnected an app',
  reset_workspace: 'You started over',
  rate_limited: 'Too many requests in a minute',
  demo_sign_in: 'Signed in to the demo',
};

/** After Start over committed, its stored files could not be removed (web or app alike). */
const START_OVER_FILES_STAYED = 'Stored files stayed after Start over';

function prefixed(prefix: string, labels: Record<string, string>): [string, string][] {
  return Object.entries(labels).map(([name, label]) => [`${prefix}.${name}`, label]);
}

/** Full action name ('mcp.get_balances') to its label. */
export const ACTIVITY_LABELS: Readonly<Record<string, string>> = Object.fromEntries([
  ['admin.capture_formats', 'You viewed the Bank SMS format counts'],
  ['admin.logo_view', 'You viewed the merchant logo review queue'],
  ['admin.logo_source', 'You updated a merchant logo source'],
  ['admin.logo_check', 'You checked a merchant logo source'],
  ['admin.logo_review', 'You reviewed a merchant logo'],
  ['web.recurring_decision', 'You reviewed a recurring charge'],
  ['app.recurring_decision', 'You reviewed a recurring charge'],
  ['system.apns_canary_claim', 'Nett started your iPhone notification test'],
  ['system.apns_canary_result', 'Nett recorded the iPhone notification test result'],
  // Written by migration 20261209070000's switch-off (D-129), not by any TypeScript.
  [
    'system.spending_money_off',
    'Nett stopped counting an account toward Safe to spend, as savings move into it',
  ],
  ['ingest.sms', 'Phone sent a bank SMS'],
  ['ingest.test', 'Phone sent a test alert'],
  ...prefixed('mcp', AGENT),
  ['mcp.unknown_tool', 'Agent asked for something Nett does not have'],
  ...prefixed('cron', SCHEDULED),
  ...prefixed('web', YOU),
  ...prefixed('web', SOMETHING_ELSE),
  ...prefixed('web', MEMORY),
  ['web.start_over_files', START_OVER_FILES_STAYED],
  ...prefixed('app', IPHONE),
  ...prefixed('app', SOMETHING_ELSE),
  ...prefixed('app', MEMORY),
  ['admin.ai_view', 'You viewed aggregate AI activity'],
  ['admin.ai_settings', 'You changed Nett’s AI settings'],
  ['app.reset_workspace_files', START_OVER_FILES_STAYED],
  ['workspace.reset', 'Ledger wiped: Nett starts counting again'],
  ['message.held_again', 'A bank message is held again: the payment it matched was voided'],
  ['message.moved', 'A bank message moved to the payment kept when its duplicate was voided'],
  ['account.delete', 'You started deleting your account: phones, agents and alerts disconnected'],
  ['account.delete_stopped', 'Deleting your account stopped before it finished'],
  // Billing (docs/billing.md): the store told Nett the subscription changed; the app asked Nett to check.
  ['billing.webhook', 'Your subscription status was updated'],
  ['billing.refresh', 'Nett checked your subscription'],
  // News (docs/email.md): the person turned Nett's news on or off (onboarding's save, Settings).
  ['news.consent', 'You changed whether Nett sends you news'],
  ['system.backfill_question_groups', 'Open questions grouped by merchant (one-off update)'],
  ['system.start_over_files_removed', 'Stored files left after Start over removed'],
]);

/** The plain-words label, or null for an action this table does not know (show the raw name). */
export function activityLabel(action: string): string | null {
  return Object.hasOwn(ACTIVITY_LABELS, action) ? (ACTIVITY_LABELS[action] ?? null) : null;
}
