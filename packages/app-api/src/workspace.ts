/**
 * Start over from the app (docs/ios/API.md "Start over"): the web's Settings → Start over
 * (apps/web/src/lib/actions/workspace.ts, lib/settings/start-over.ts) as two endpoints.
 *
 * The reset is the web's own: workspace.resetWorkspace, one transaction through RLS that refuses the
 * demo and writes its own `workspace.reset` audit row; the route audits around it as
 * `app.reset_workspace`, as the web's mutate audits `web.start_over`. The stored files go after the
 * commit (handler.ts, `remove_owner_files`), as the web's startOverAction removes them.
 *
 * The limit (workspace.RESETS_PER_HOUR an hour, the web's resets included) and the lock on the
 * owner's profile are the use-case's own, so both callers share them; a refusal carries its wait,
 * which errors.ts sends as Retry-After.
 */
import { dateInZone } from '@nett/core/ledger/dates.ts';
import { START_OVER_PHRASE, isStartOverConfirmation } from '@nett/core/typed-phrase.ts';
import { access, workspace } from '@nett/server';
import type { WorkspaceCounts } from '@nett/server/contracts.ts';
import type { Ctx } from '@nett/server/db.ts';
import { AppApiError, parseWith } from './errors.ts';
import { noInput, read, write } from './routes.ts';
import type { Call, Route } from './routes.ts';
import { resetBody } from './schemas.ts';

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

/**
 * The reset body, with the typed phrase checked by the rule the web's ConfirmSheet and action use
 * (@nett/core typed-phrase.ts): the screen is not the only guard.
 */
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
    // The web's reset, its limit and lock included (it audits itself as workspace.reset); then,
    // after the commit, the files.
    run: async (ctx, input) => workspace.resetWorkspace(ctx, { trackFrom: input.trackFrom }),
    detail: (out) => ({ deleted: out.deletedTotal }),
    afterCommit: 'remove_owner_files',
  }),
];
