import { describe, expect, it } from 'vitest';
import { TOOL_SCOPES } from '@nett/mcp/schemas.ts';
import type { AuditEntryView } from '@nett/server/contracts.ts';
import { JOB_NAMES } from '@nett/server/platform/cron.ts';
import { activityLabel, ACTIVITY_LABELS } from './activity-labels';
import { activityRow } from './activity-row';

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
  // The iPhone app's API: its writes audit as app.<route name>, plus a few of its own rows.
  ...texts(
    import.meta.glob(['/packages/app-api/src/**/*.ts', '!**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  ),
  ...texts(
    import.meta.glob('/supabase/functions/**/*.ts', { query: '?raw', import: 'default', eager: true }),
  ),
  // One-off scripts run against production too (the question-groups backfill audits per owner).
  ...texts(
    import.meta.glob(['/scripts/**/*.ts', '!**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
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
  return new Set([...dotted, ...web, ...appWrites(), ...mcp, ...cron]);
}

/**
 * The app API's writes: each route table entry `write({ … name: 'x', … })` audits as app.x (routes.ts
 * write()). The name is the first one after each write({.
 */
function appWrites(): string[] {
  return Object.entries(SOURCES)
    .filter(([path]) => path.includes('/packages/app-api/src/'))
    .flatMap(([, text]) =>
      [...text.matchAll(/\bwrite\(\{[\s\S]*?\bname: '(?<name>[a-z_]+)'/gu)].map(
        (m) => `app.${m.groups?.name ?? ''}`,
      ),
    );
}

describe('activity log labels', () => {
  it('reads the source of every package that emits audit actions', () => {
    const paths = Object.keys(SOURCES);
    expect(paths.some((path) => path.endsWith('packages/server/src/db.ts'))).toBe(true);
    expect(paths.some((path) => path.endsWith('packages/mcp/src/call.ts'))).toBe(true);
    expect(paths.some((path) => path.endsWith('apps/web/src/lib/data/mutate.ts'))).toBe(true);
    expect(paths.some((path) => path.endsWith('packages/app-api/src/handler.ts'))).toBe(true);
  });

  it('finds the iPhone app’s actions: its writes and its own rows', () => {
    const app = new Set([...emittedActions()].filter((a) => a.startsWith('app.')));
    expect(
      [
        'app.reset_workspace',
        'app.reset_workspace_files',
        'app.rate_limited',
        'app.add_transaction',
        'app.update_profile',
        'app.refile_transaction',
        'app.recurring_decision',
        'app.explain_question',
        'app.answer_proposal',
        'app.confirm_proposal',
        'app.undo_proposal',
        'app.remember_proposal',
        'app.update_memory_fact',
        'app.delete_memory_fact',
      ].filter((a) => !app.has(a)),
    ).toStrictEqual([]);
    // The route table has 32 writes through the standard audit wrapper.
    expect(appWrites()).toHaveLength(32);
  });

  it('says the app’s actions in the web’s words, and Start over’s files staying, on both sides', () => {
    expect([
      activityLabel('app.reset_workspace'),
      activityLabel('app.add_transaction'),
      activityLabel('app.revoke_grant'),
      activityLabel('app.reset_workspace_files'),
      activityLabel('web.start_over_files'),
    ]).toStrictEqual([
      'You started over',
      'You added a payment',
      'You disconnected an app',
      'Stored files stayed after Start over',
      'Stored files stayed after Start over',
    ]);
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

  it('says when Nett itself stopped counting a savings account toward Safe to spend (D-129)', () => {
    // Written by the migration's switch-off, which no TypeScript emits, so it is listed here.
    expect(activityLabel('system.spending_money_off')).toBe(
      'Nett stopped counting an account toward Safe to spend, as savings move into it',
    );
  });

  it('says what happened in plain words', () => {
    expect(activityLabel('mcp.get_balances')).toBe('Agent read your balances');
    expect(activityLabel('ingest.sms')).toBe('Phone sent a bank SMS');
    expect(activityLabel('web.answer_question')).toBe('You answered a question');
  });

  it('falls back to nothing for an action it does not know (the row then says it in general words)', () => {
    expect(activityLabel('web.something_new')).toBeNull();
  });
});

/**
 * What a user must never read in the activity log (D-045): action ids, snake_case,
 * cron./web./mcp./ingest. names, ids, actor-type codes. Kept here, apart from the code under test.
 */
const INTERNAL: readonly RegExp[] = [
  /\b(?:web|app|mcp|cron|ingest)\.\w+/u,
  /\b[a-z0-9]+(?:_[a-z0-9]+)+\b/u,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/iu,
  /\b(?:oauth|system|agent_token)\b/u,
];

/** The names Nett gives its own actors in code ('Scheduler', 'Demo seed', …), scraped from the source. */
function builtInActorLabels(): [AuditEntryView['actorType'], string][] {
  return Object.values(SOURCES)
    .flatMap((text) => text.split('\n'))
    .flatMap((line) => {
      const m = /type: '(?<type>system|web)'.*label: '(?<label>[^']+)'/u.exec(line)?.groups;
      return m?.type === 'system' || m?.type === 'web'
        ? [[m.type, m.label ?? ''] as [AuditEntryView['actorType'], string]]
        : [];
    });
}

const PEOPLES_NAMES: Actor[] = [
  { actorType: 'web', actorLabel: null },
  { actorType: 'device', actorLabel: 'Sample phone' },
  { actorType: 'device', actorLabel: null },
  { actorType: 'agent_token', actorLabel: 'Sample agent' },
  { actorType: 'agent_token', actorLabel: null },
  { actorType: 'oauth', actorLabel: 'Sample app' },
  // An unnamed OAuth client is labelled with its client id.
  { actorType: 'oauth', actorLabel: '0b3f1c2e-00aa-4000-8000-000000000001' },
  { actorType: 'system', actorLabel: null },
];

type Actor = Pick<AuditEntryView, 'actorType' | 'actorLabel'>;

/** The row's text when it would show something internal, else nothing. */
function leakOf(action: string, actor: Actor, outcome: AuditEntryView['outcome']): string[] {
  const row = activityRow({ action, outcome, ...actor });
  const text = [row.what, row.who, row.outcome].join(' | ');
  return INTERNAL.some((re) => re.test(text)) ? [`${action} by ${actor.actorType}: ${text}`] : [];
}

function whoFor(actor: Actor): string {
  return activityRow({ action: 'mcp.get_balances', outcome: 'ok', ...actor }).who;
}

function whatFor(action: string): string {
  return activityRow({ action, outcome: 'ok', actorType: 'web', actorLabel: null }).what;
}

function outcomeFor(outcome: AuditEntryView['outcome']): string {
  return activityRow({ action: 'web.create_device', outcome, actorType: 'web', actorLabel: null }).outcome;
}

describe('activity log rows', () => {
  it('finds the names Nett gives its own actors, so a new one is checked too', () => {
    const labels = new Set(builtInActorLabels().map(([, label]) => label));
    expect(['Scheduler', 'Demo seed', 'Push dispatcher', 'Demo sign-in'].every((l) => labels.has(l))).toBe(
      true,
    );
  });

  it('never renders an internal identifier, for any action, actor or outcome', () => {
    const actors: Actor[] = [
      ...PEOPLES_NAMES,
      ...builtInActorLabels().map(([actorType, actorLabel]) => ({ actorType, actorLabel })),
    ];
    const actions = [
      ...emittedActions(),
      'web.something_new',
      'mcp.new_tool',
      'cron.new_job',
      'ingest.email',
      'odd',
    ];
    const outcomes: AuditEntryView['outcome'][] = ['ok', 'denied', 'error'];
    const leaks = actions.flatMap((action) =>
      actors.flatMap((actor) => outcomes.flatMap((outcome) => leakOf(action, actor, outcome))),
    );
    expect(leaks).toStrictEqual([]);
  });

  it("never names Nett's own parts: a scheduled job is by Nett, not by its Scheduler", () => {
    const named = builtInActorLabels().filter(([actorType, actorLabel]) =>
      whoFor({ actorType, actorLabel }).includes(actorLabel),
    );
    expect(named).toStrictEqual([]);
  });

  it('says a scheduled demo reset in plain words', () => {
    expect(
      activityRow({ action: 'cron.demo_reset', outcome: 'ok', actorType: 'system', actorLabel: 'Scheduler' }),
    ).toStrictEqual({ what: 'Demo data reset automatically', who: 'Nett', outcome: 'Done' });
  });

  it('says the iPhone app’s actions are yours, on the iPhone (the app’s own words)', () => {
    const app = { actorType: 'web', actorLabel: 'Nett for iPhone' } as const;
    expect([
      activityRow({ action: 'app.reset_workspace', outcome: 'ok', ...app }),
      activityRow({ action: 'app.something_new', outcome: 'ok', ...app }),
      activityRow({ action: 'web.start_over', outcome: 'ok', actorType: 'web', actorLabel: null }),
    ]).toStrictEqual([
      { what: 'You started over', who: 'You, on the iPhone', outcome: 'Done' },
      { what: 'You made a change', who: 'You, on the iPhone', outcome: 'Done' },
      { what: 'You started over', who: 'You, on the web', outcome: 'Done' },
    ]);
  });

  it("names people's own devices, tokens and apps, and nothing Nett generated", () => {
    expect([
      whoFor({ actorType: 'agent_token', actorLabel: 'Sample agent' }),
      whoFor({ actorType: 'agent_token', actorLabel: null }),
      whoFor({ actorType: 'device', actorLabel: 'Sample phone' }),
      whoFor({ actorType: 'oauth', actorLabel: 'Sample app' }),
      whoFor({ actorType: 'oauth', actorLabel: '0b3f1c2e-00aa-4000-8000-000000000001' }),
      whoFor({ actorType: 'web', actorLabel: 'Demo sign-in' }),
    ]).toStrictEqual([
      'Agent token: Sample agent',
      'An agent token',
      'Device: Sample phone',
      'Connected app: Sample app',
      'A connected app',
      'You, on the web',
    ]);
  });

  it('says an action it has no label for in general words, by family', () => {
    expect(
      ['web.something_new', 'mcp.new_tool', 'cron.new_job', 'ingest.email', 'odd'].map((a) => whatFor(a)),
    ).toStrictEqual([
      'You made a change',
      'Your agent made a request',
      'Nett ran a scheduled task',
      'A device sent Nett something',
      'Something changed',
    ]);
  });

  it('says whether it was allowed', () => {
    expect([outcomeFor('ok'), outcomeFor('denied'), outcomeFor('error')]).toStrictEqual([
      'Done',
      'Refused',
      'Failed',
    ]);
  });
});
