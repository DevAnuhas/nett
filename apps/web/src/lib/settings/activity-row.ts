/**
 * One activity log row in plain words (design review 2): what happened, who did it, and whether it
 * was allowed. Nothing nett generates is shown raw: no action ids ("cron.demo_reset"), no actor-type
 * codes, no names of nett's own parts ("Scheduler"), no client ids. People's own names for their
 * devices, agent tokens and apps are shown as they typed them. Pure.
 */
import type { AuditEntryView } from '@nett/server/contracts.ts';
import { activityLabel } from './activity-labels';

export interface ActivityRowText {
  what: string;
  who: string;
  outcome: string;
}

type RowInput = Pick<AuditEntryView, 'action' | 'actorType' | 'actorLabel' | 'outcome'>;

/** For an action the label table does not know yet: general words by its family, never its name. */
const FAMILY: Readonly<Record<string, string>> = {
  web: 'You made a change',
  app: 'You made a change',
  mcp: 'Your agent made a request',
  cron: 'nett ran a scheduled task',
  ingest: 'A device sent nett something',
};

const OUTCOME: Record<AuditEntryView['outcome'], string> = { ok: 'Done', denied: 'Refused', error: 'Failed' };

/** An unnamed OAuth client is labelled with its client id. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** A name the owner gave (device, token, app), or null when there is none to show. */
function ownName(label: string | null): string | null {
  const name = label?.trim() ?? '';
  return name === '' || UUID.test(name) ? null : name;
}

/**
 * Who, by actor type. The web actor's labels ("Demo sign-in") and the system's ("Scheduler", "Push
 * dispatcher", "Demo seed") name nett's own parts, so they are never shown: to the owner it is them or nett.
 */
const WHO: Record<AuditEntryView['actorType'], (name: string | null, action: string) => string> = {
  // The iPhone app signs in as the person (actor `web`); its actions are app.* (packages/app-api).
  web: (_, action) => (action.startsWith('app.') ? 'You, on the iPhone' : 'You, on the web'),
  device: (name) => (name === null ? 'A device' : `Device: ${name}`),
  agent_token: (name) => (name === null ? 'An agent token' : `Agent token: ${name}`),
  oauth: (name) => (name === null ? 'A connected app' : `Connected app: ${name}`),
  system: () => 'nett',
};

function what(action: string): string {
  const family = action.split('.', 1)[0] ?? '';
  return (
    activityLabel(action) ??
    (Object.hasOwn(FAMILY, family) ? FAMILY[family] : undefined) ??
    'Something changed'
  );
}

export function activityRow(entry: RowInput): ActivityRowText {
  return {
    what: what(entry.action),
    who: WHO[entry.actorType](ownName(entry.actorLabel), entry.action),
    outcome: OUTCOME[entry.outcome],
  };
}
