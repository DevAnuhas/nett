import { describe, expect, it } from 'vitest';
import { TOOL_SCOPES } from '@nett/mcp/schemas.ts';
import { JOB_NAMES } from '@nett/server/platform/cron.ts';
import { activityLabel, ACTIVITY_LABELS } from './activity-labels';

/** Keeps the entries a raw glob gave as text. */
function texts(found: Record<string, unknown>): [string, string][] {
  return Object.entries(found).flatMap(([path, text]) => (typeof text === 'string' ? [[path, text]] : []));
}

/** The source text of every non-test file that can emit an audit action, keyed by repo path (Vite glob). */
const SOURCES: Record<string, string> = Object.fromEntries([
  ...texts(
    import.meta.glob(['/packages/server/src/**/*.ts', '!**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ),
  ...texts(
    import.meta.glob(['/packages/mcp/src/**/*.ts', '!**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ),
  ...texts(
    import.meta.glob('/supabase/functions/**/*.ts', { query: '?raw', import: 'default', eager: true }),
  ),
  ...texts(
    import.meta.glob(['/apps/web/src/**/*.{ts,tsx}', '!**/*.test.{ts,tsx}'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ),
]);

/** Lines that set an audit action, in files whose path matches. */
function actionLines(pathPart: string): string[] {
  return Object.entries(SOURCES)
    .filter(([path]) => path.includes(pathPart))
    .flatMap(([, text]) => text.split('\n'))
    .filter((line) => /\baction: /u.test(line));
}

/** Every audit action the code can emit: dotted literals, mutate()'s web actions, composed families. */
function emittedActions(): Set<string> {
  const dotted = actionLines('/').flatMap((line) =>
    [...line.matchAll(/'(?<action>[a-z]+\.[a-z_]+)'/gu)].map((m) => m.groups?.action ?? ''),
  );
  // lib/actions calls mutate({ action: 'x' }), which audits it as web.x.
  const web = actionLines('/lib/actions/').flatMap((line) =>
    [...line.matchAll(/\baction: '(?<action>[a-z_]+)'/gu)].map((m) => `web.${m.groups?.action ?? ''}`),
  );
  const mcp = [...Object.keys(TOOL_SCOPES), 'unknown_tool'].map((tool) => `mcp.${tool}`);
  const cron = JOB_NAMES.map((job) => `cron.${job}`);
  return new Set([...dotted, ...web, ...mcp, ...cron]);
}

describe('activity log labels', () => {
  it('reads the source of every package that emits audit actions', () => {
    const paths = Object.keys(SOURCES);
    expect(paths.some((path) => path.endsWith('packages/server/src/db.ts'))).toBe(true);
    expect(paths.some((path) => path.endsWith('packages/mcp/src/call.ts'))).toBe(true);
    expect(paths.some((path) => path.endsWith('apps/web/src/lib/data/mutate.ts'))).toBe(true);
  });

  it('finds actions of every kind: SMS, web, agent and scheduled', () => {
    const actions = emittedActions();
    expect(['ingest.sms', 'web.update_profile', 'web.push_subscribe'].every((a) => actions.has(a))).toBe(
      true,
    );
    expect(['mcp.get_balances', 'cron.digest'].every((a) => actions.has(a))).toBe(true);
  });

  it('has a human label for every audit action the code emits', () => {
    const missing = [...emittedActions()].filter((action) => !(action in ACTIVITY_LABELS)).toSorted();
    expect(missing).toStrictEqual([]);
  });

  it('says what happened in plain words', () => {
    expect(activityLabel('mcp.get_balances')).toBe('Agent read your balances');
    expect(activityLabel('ingest.sms')).toBe('Phone sent a bank SMS');
    expect(activityLabel('web.answer_question')).toBe('You answered a question');
  });

  it('falls back to nothing for an action it does not know, so the row shows the raw name', () => {
    expect(activityLabel('web.something_new')).toBeNull();
  });
});
