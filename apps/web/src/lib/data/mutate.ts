/**
 * The write path for every Server Action: re-authorises the session, runs the use-case through
 * `audited` (one audit row, action 'web.<name>'), and returns a serialisable result instead of
 * throwing, so the client can roll back optimistic UI with a precise message.
 */
import 'server-only';
import { audited, NettError } from '@nett/server';
import type { Ctx } from '@nett/server';
import { getSql, keepAlive, WRITE_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { sleep } from '@/lib/sleep';
import { toUiError } from '@/lib/ui-error';
import type { UiErrorExplain, UiErrorOverrides } from '@/lib/ui-error';
import type { ActionResult } from './result';
import { getViewer } from './viewer';

export interface Mutation<T> {
  /** Audit action without the prefix: 'answer_question' -> 'web.answer_question'. */
  action: string;
  real: (ctx: Ctx) => Promise<T>;
  /** Dev fixture mode: what the server would have returned. Import fixtures dynamically inside. */
  fixture: () => T | Promise<T>;
  target?: (result: T) => { type: string; id: string } | undefined;
  /** Audit detail. Never secrets, file contents or SMS text. */
  detail?: Record<string, unknown>;
  overrides?: UiErrorOverrides;
  /**
   * Words for a refusal the use-case explains itself (a NettError whose message is written for
   * people, e.g. Undo's reasons); undefined keeps the generic copy for its code.
   */
  explain?: UiErrorExplain;
}

const FIXTURE_LATENCY_MS = 350;

export async function mutate<T>(mutation: Mutation<T>): Promise<ActionResult<T>> {
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') {
    await sleep(FIXTURE_LATENCY_MS);
    return { ok: true, data: await mutation.fixture() };
  }
  try {
    const data = await keepAlive(
      audited(
        getSql(),
        viewer.actor,
        {
          action: `web.${mutation.action}`,
          target: mutation.target,
          detail: mutation.detail,
          now: viewer.now,
          acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
        },
        mutation.real,
      ),
    );
    return { ok: true, data };
  } catch (error) {
    if (!(error instanceof NettError)) logServerError(`web.${mutation.action}`, error);
    return { ok: false, error: toUiError(error, mutation.overrides, mutation.explain) };
  }
}
