/**
 * Start over from the app (docs/ios/API.md "Start over"): the web's Settings → Start over
 * (apps/web/src/lib/actions/workspace.ts, lib/settings/start-over.ts) as two endpoints.
 *
 * The reset is the web's own: workspace.resetWorkspace, one transaction through RLS that refuses the
 * demo and writes its own `workspace.reset` audit row; the route audits around it as
 * `app.reset_workspace`, as the web's mutate audits `web.start_over`. The stored files go after the
 * commit (handler.ts, `remove_owner_files`), as the web's startOverAction removes them.
 *
 * Where the app differs: it sends the first day nett counts (its screen has the picker; the web
 * resets to the first of this month and asks on the first setup step), and resets are limited to
 * APP_LIMITS.resetsPerHour.
 */
import { dateInZone } from '@nett/core/ledger/dates.ts';
import { access, workspace } from '@nett/server';
import type { ResetWorkspaceResult, WorkspaceCounts } from '@nett/server/contracts.ts';
import type { Ctx } from '@nett/server/db.ts';
import { AppApiError, parseWith } from './errors.ts';
import { APP_LIMITS } from './limits.ts';
import { noInput, read, write } from './routes.ts';
import type { Call, Route } from './routes.ts';
import { resetBody } from './schemas.ts';

/** What the person types to confirm: the web's START_OVER_PHRASE (a unit test holds them equal). */
export const START_OVER_PHRASE = 'start over';

/** The web's rule (lib/feedback/typed-confirmation.ts): case and spacing forgiven, words must match. */
function normalise(text: string): string {
  return text.trim().replaceAll(/\s+/gu, ' ').toLocaleLowerCase('en');
}

/** Whether `typed` confirms `phrase`, exactly as the web's ConfirmSheet decides it. */
export function matchesTypedPhrase(typed: string, phrase: string): boolean {
  const wanted = normalise(phrase);
  return wanted !== '' && normalise(typed) === wanted;
}

/** The web's isStartOverConfirmation: only a string that matches the phrase. */
export function isStartOverConfirmation(typed: unknown): boolean {
  return typeof typed === 'string' && matchesTypedPhrase(typed, START_OVER_PHRASE);
}

/** One line of what Start over deletes, in the web's words, with its rows today. */
export interface StartOverLine {
  label: string;
  /**
   * Rows stored across the tables this line covers (a size, not a count of things: one payment is
   * several rows). Zero when there is nothing yet.
   */
  rows: number;
}

/**
 * One line of what Start over keeps, in the web's words. No row count: the kept tables are mostly
 * request counters and the activity log, whose rows mean nothing to a person (review-32).
 */
export interface KeptLine {
  label: string;
}

/** GET /v1/workspace: the web's Start over section, and what the app's picker needs. */
export interface WorkspaceView {
  /** workspace.startOverList('wiped'), in its order. */
  deletes: StartOverLine[];
  /** workspace.startOverList('kept'), in its order, labels only. */
  keeps: KeptLine[];
  /** The first day nett counts now (null: everything counts). */
  trackFrom: string | null;
  /** The first of this month in the owner's zone: the picker's starting day, as on the web. */
  defaultTrackFrom: string;
  /** Today in the owner's zone: the latest day the reset takes. */
  today: string;
  /** What to type to confirm. */
  phrase: string;
  /** The demo cannot start over (the web says "Not available in the demo."). */
  isDemo: boolean;
}

/**
 * The lines the web lists as deleted, each with the rows of its tables. A table no line names (one
 * the database has and WORKSPACE_TABLES does not) belongs to no line; a server DB test keeps the
 * two equal.
 */
export function wipedLines(counts: WorkspaceCounts): StartOverLine[] {
  const rows = new Map<string, number>();
  for (const { table, rows: n } of counts.wiped) {
    const known = workspace.WORKSPACE_TABLES[table];
    if (known?.reset === 'wiped') rows.set(known.what, (rows.get(known.what) ?? 0) + n);
  }
  return workspace.startOverList('wiped').map((label) => ({ label, rows: rows.get(label) ?? 0 }));
}

/** The lines the web lists as kept, labels only. */
export function keptLines(): KeptLine[] {
  return workspace.startOverList('kept').map((label) => ({ label }));
}

export async function workspaceView(ctx: Ctx): Promise<WorkspaceView> {
  const profile = await access.getProfile(ctx);
  const counts = await workspace.workspaceCounts(ctx);
  return {
    deletes: wipedLines(counts),
    keeps: keptLines(),
    trackFrom: profile.trackFrom,
    defaultTrackFrom: workspace.defaultTrackFrom(ctx.now, profile.timeZone),
    today: dateInZone(ctx.now, profile.timeZone),
    phrase: START_OVER_PHRASE,
    isDemo: profile.isDemo,
  };
}

const HOUR_SECONDS = 3600;

/**
 * At most APP_LIMITS.resetsPerHour resets in the last hour, the web's included: counted in the
 * activity log (resetWorkspace writes `workspace.reset` there, and a reset keeps the log). The
 * owner's profile row is locked first, so two resets at once cannot both pass the count: the
 * second waits for the first to commit, then sees its row. Database time throughout, as the
 * audit rows are stamped with it.
 */
async function assertResetAllowed(ctx: Ctx): Promise<void> {
  await ctx.tx`select 1 from nett.profiles where owner_id = ${ctx.userId} for update`;
  const [count] = await ctx.tx<{ resets: number }[]>`
    select count(*)::int as resets from nett.audit_log
    where owner_id = ${ctx.userId} and action = 'workspace.reset' and at > now() - interval '1 hour'`;
  const resets = count?.resets ?? 0;
  if (resets < APP_LIMITS.resetsPerHour) return;
  // A reset is allowed again once the hour holds fewer than the limit: when the
  // (resets - limit + 1)-th oldest leaves it, not the oldest (review-32). With resets 50, 40, 30
  // and 10 minutes ago and a limit of 3, that is the one 40 minutes ago: 20 minutes from now.
  const [next] = await ctx.tx<{ retry: number | null }[]>`
    select ceil(extract(epoch from (at + interval '1 hour' - now())))::int as retry
    from nett.audit_log
    where owner_id = ${ctx.userId} and action = 'workspace.reset' and at > now() - interval '1 hour'
    order by at offset ${resets - APP_LIMITS.resetsPerHour} limit 1`;
  const retryAfter = Math.min(HOUR_SECONDS, Math.max(1, next?.retry ?? HOUR_SECONDS));
  const minutes = Math.ceil(retryAfter / 60);
  throw new AppApiError(
    'rate_limited',
    `You started over ${resets} times in the last hour. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    { retryAfter },
  );
}

/** POST /v1/workspace/reset, inside the audited transaction: the limit, then the web's reset. */
export async function resetFromApp(ctx: Ctx, input: { trackFrom: string }): Promise<ResetWorkspaceResult> {
  await assertResetAllowed(ctx);
  return workspace.resetWorkspace(ctx, { trackFrom: input.trackFrom });
}

/** The reset body, with the typed phrase checked by the web's rule (the screen is not the only guard). */
function resetInput(call: Call): { trackFrom: string } {
  const body = parseWith(resetBody, call.body);
  if (!isStartOverConfirmation(body.confirmation)) {
    throw new AppApiError('invalid_input', `Type ${START_OVER_PHRASE} to confirm.`);
  }
  return { trackFrom: body.trackFrom };
}

/** GET /v1/workspace and POST /v1/workspace/reset (endpoints.ts adds them to the route table). */
export const WORKSPACE_ROUTES: Route[] = [
  read({
    pattern: '/v1/workspace',
    parse: noInput,
    // What Start over deletes and keeps (the web's lists, with rows), and the picker's days.
    run: async (ctx) => workspaceView(ctx),
  }),
  write({
    method: 'POST',
    pattern: '/v1/workspace/reset',
    name: 'reset_workspace',
    parse: resetInput,
    // The web's reset (it audits itself as workspace.reset); then, after the commit, the files.
    run: async (ctx, input) => resetFromApp(ctx, input),
    detail: (out) => ({ deleted: out.deletedTotal }),
    afterCommit: 'remove_owner_files',
  }),
];
