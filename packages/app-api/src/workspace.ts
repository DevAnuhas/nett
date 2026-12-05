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
import type { Ctx, TxSql } from '@nett/server/db.ts';
import type { StartOverLineText, StartOverThingCounts } from '@nett/server/workspace.ts';
import { AppApiError, parseWith } from './errors.ts';
import { noInput, read, write } from './routes.ts';
import type { Call, ReadEnv, Report, Route } from './routes.ts';
import { resetBody } from './schemas.ts';

/**
 * One line of what Start over deletes, in the web's words, with what it holds today in the web's
 * words too: `summary` is "1,204 transactions, 3 rules", null when it holds nothing
 * (workspace.startOverCountText, counts of things, never table rows).
 */
export type StartOverLine = StartOverLineText;

/**
 * One line of what Start over keeps, in the web's words: labels only, as the web lists them (the
 * kept tables are mostly request counters and the activity log, nothing a person counts).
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
  /** The first day Nett counts now (null: everything counts). */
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

/** The lines the web lists as kept, labels only. */
export function keptLines(): KeptLine[] {
  return workspace.startOverList('kept').map((label) => ({ label }));
}

/**
 * Start over's Deletes lines with what each holds (the web's words), counted inside `savepoint`. If
 * the count fails, the lines still come, each with `summary: null`, and the failure is reported once
 * (D-114: the lists still show, on the web and in the app). Only the count's own failure falls back.
 * A failed rollback fails the request; a lost connection fails it too (the read's transaction has
 * gone with it), and the log may then also carry the count's line.
 */
export async function countedLines<Tx>(
  savepoint: (fn: (tx: Tx) => Promise<StartOverThingCounts>) => Promise<StartOverThingCounts>,
  count: (tx: Tx) => Promise<StartOverThingCounts>,
  report: Report,
): Promise<StartOverLine[]> {
  // The count's own failure, boxed inside the savepoint: what the catch below may fall back from.
  const seen: { failure?: { error: unknown } } = {};
  try {
    const counts = await savepoint(async (tx) => {
      try {
        return await count(tx);
      } catch (error) {
        seen.failure = { error };
        throw error;
      }
    });
    return workspace.startOverCountText(counts);
  } catch (error) {
    if (seen.failure === undefined || error !== seen.failure.error) throw error;
    const cause = error instanceof Error ? error.message : 'unknown cause';
    report(new Error(`start over counts: ${cause}`));
    return workspace.startOverList('wiped').map((label) => ({ label, summary: null }));
  }
}

export async function workspaceView(ctx: Ctx, env: ReadEnv): Promise<WorkspaceView> {
  // The web's own lines and counts (apps/web/src/lib/data/settings.ts), in a savepoint of their own,
  // so a failed count leaves the read usable: the profile is read after it.
  const countThings = env.services.countStartOverThings ?? workspace.countStartOverThings;
  const deletes = await countedLines<TxSql>(
    async (fn) => ctx.tx.savepoint(fn),
    async (tx) => countThings({ ...ctx, tx }),
    env.report,
  );
  const profile = await access.getProfile(ctx);
  return {
    deletes,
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
    // What Start over deletes (with what each line holds) and keeps, and the picker's days.
    run: async (ctx, _input, env) => workspaceView(ctx, env),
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
