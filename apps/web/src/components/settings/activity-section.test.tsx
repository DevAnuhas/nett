// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AuditEntryView } from '@nett/server/contracts.ts';
import { ActivitySection } from './activity-section';

function entry(id: number, partial: Partial<AuditEntryView>): AuditEntryView {
  return {
    id,
    at: '2026-12-02T03:30:00Z',
    actorType: 'web',
    actorLabel: null,
    action: 'web.update_profile',
    targetType: null,
    targetId: null,
    outcome: 'ok',
    ...partial,
  };
}

const ENTRIES: readonly AuditEntryView[] = [
  entry(1, { action: 'cron.demo_reset', actorType: 'system', actorLabel: 'Scheduler' }),
  entry(2, { action: 'web.something_new' }),
  entry(3, {
    action: 'mcp.get_balances',
    actorType: 'oauth',
    actorLabel: '0b3f1c2e-00aa-4000-8000-000000000001',
    outcome: 'denied',
  }),
];
const NONE: readonly AuditEntryView[] = [];

describe('<ActivitySection> (Settings, Activity log)', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows plain words only, and keeps the action as data for tools', () => {
    render(<ActivitySection today="2026-12-02" timeZone="Asia/Colombo" entries={ENTRIES} />);
    const log = screen.getByRole('region', { name: 'Activity log' });
    const text = log.textContent;
    const said = [
      'Demo data reset automatically',
      'You made a change',
      'Agent read your balances',
      'A connected app',
      'Refused',
    ];
    expect(said.filter((words) => !text.includes(words))).toStrictEqual([]);
    const internal = ['cron.', 'web.', 'mcp.', 'Scheduler', 'demo_reset', 'oauth', '0b3f1c2e'];
    expect(internal.filter((id) => text.includes(id))).toStrictEqual([]);
    expect([...log.querySelectorAll('li')].map((li) => li.dataset.action)).toStrictEqual([
      'cron.demo_reset',
      'web.something_new',
      'mcp.get_balances',
    ]);
  });

  it('says so when there is nothing yet', () => {
    render(<ActivitySection today="2026-12-02" timeZone="Asia/Colombo" entries={NONE} />);
    expect(screen.getByRole('region', { name: 'Activity log' }).textContent).toContain('Nothing yet.');
  });
});
