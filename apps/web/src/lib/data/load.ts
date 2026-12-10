/**
 * The read path for every screen. A Server Component calls a small data function; it runs the
 * real use-case through withUser (RLS) or, in dev fixture mode, returns synthetic data. Errors
 * never crash a page: they come back as a UiError the section renders as a designed state.
 * Swapping a stub for the real implementation needs no UI change.
 */
import 'server-only';
import { NettError, withUser } from '@nett/server';
import type { Ctx } from '@nett/server';
import { getReadSql, keepAlive, READ_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { toUiError, uiError } from '@/lib/ui-error';
import type { UiError } from '@/lib/ui-error';
import type { FixtureScenario } from './scenario';
import { getViewer } from './viewer';
import type { Viewer } from './viewer';

export type Loaded<T> = { ok: true; data: T } | { ok: false; error: UiError };

export interface Source<T> {
  /** For logs only, e.g. 'home.safeToSpend'. */
  name: string;
  real: (ctx: Ctx, viewer: Extract<Viewer, { kind: 'user' }>) => Promise<T>;
  /** Dev fixture mode. Import fixtures dynamically inside, so production never loads them. */
  fixture: (scenario: FixtureScenario, viewer: Viewer) => T | Promise<T>;
}

/** Dev fixture mode's answer for a read: its fixture, or the error scenario's refusal. */
export async function fixtureLoaded<T>(
  viewer: Extract<Viewer, { kind: 'fixture' }>,
  fixture: Source<T>['fixture'],
): Promise<Loaded<T>> {
  if (viewer.scenario === 'error') return { ok: false, error: uiError('not_implemented') };
  try {
    return { ok: true, data: await fixture(viewer.scenario, viewer) };
  } catch (error) {
    return { ok: false, error: toUiError(error) };
  }
}

export async function load<T>(source: Source<T>): Promise<Loaded<T>> {
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return fixtureLoaded(viewer, source.fixture);
  try {
    const data = await keepAlive(
      withUser(getReadSql(), viewer.actor, async (ctx) => source.real(ctx, viewer), {
        readOnly: true,
        now: viewer.now,
        acquireTimeoutMs: READ_ACQUIRE_TIMEOUT_MS,
      }),
    );
    return { ok: true, data };
  } catch (error) {
    if (!(error instanceof NettError && error.code === 'not_implemented')) logServerError(source.name, error);
    return { ok: false, error: toUiError(error) };
  }
}
