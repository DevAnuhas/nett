// @vitest-environment happy-dom
/**
 * After Revoke, Disconnect or Remove in Settings, the row leaves the list. Focus then goes to the
 * next row, else the section's heading (the owner's rule), whatever the order in which the action's
 * answer, the sheet's close and the list refresh land. Cancel and a failed action keep the opener.
 * Each screen's list is drawn as the screen draws it (ConfirmButton in each row).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useCallback, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SectionHeader } from '@/components/nett/section-header';
import type { ActionResult } from '@/lib/data/result';
import { sheetsClosed, stubViewport } from '@/lib/testing/sheet';
import { ConfirmButton } from './confirm-button';

interface Screen {
  name: string;
  /** The section's heading, which takes focus after the last row. */
  heading: string;
  verb: string;
  /** A list heading of its own that leaves with the list (Connected apps). */
  listHeading?: string;
  /** A control before the row's action (a passkey's Rename): the next row's first control. */
  first?: string;
}

const DEVICES: Screen = { name: 'devices', heading: 'Devices', verb: 'Revoke' };

const SCREENS: Screen[] = [
  DEVICES,
  { name: 'agent tokens', heading: 'Agents', verb: 'Revoke' },
  { name: 'connected apps', heading: 'Agents', verb: 'Disconnect', listHeading: 'Connected apps' },
  { name: 'passkeys', heading: 'Passkeys', verb: 'Remove', first: 'Rename' },
];

const OK: ActionResult<unknown> = { ok: true, data: null };
const FAILED: ActionResult<unknown> = {
  ok: false,
  error: { code: 'unexpected', title: 'Something went wrong', message: 'Try again.', retryable: true },
};

/** When the removed row leaves: with the action's answer (before the sheet closes) or with a later refresh. */
type Leaves = 'before' | 'after';

const NAMES = ['One', 'Two'];

/** The name of the control focus should land on in the row called `name`: its first one. */
function firstControl(shape: Screen, name: string): string {
  return `${shape.first ?? shape.verb} ${name}`;
}

async function noAction(): Promise<ActionResult<unknown>> {
  return OK;
}

function SettingsList({
  shape,
  names,
  result,
  leaves,
}: {
  shape: Screen;
  names: string[];
  result: ActionResult<unknown>;
  leaves: Leaves;
}) {
  const [rows, setRows] = useState(names);
  const [removed, setRemoved] = useState<string[]>([]);
  const handleRefresh = useCallback(() => {
    setRows((now) => now.filter((n) => !removed.includes(n)));
  }, [removed]);
  // One action per row, standing in for the server's: the row leaves with the answer, or later.
  const actions = useMemo(
    () =>
      new Map(
        names.map((n) => [
          n,
          async () => {
            if (result.ok && leaves === 'before') setRows((now) => now.filter((x) => x !== n));
            if (result.ok && leaves === 'after') setRemoved((now) => [...now, n]);
            return result;
          },
        ]),
      ),
    [leaves, names, result],
  );
  const list = (
    <ul aria-label={shape.listHeading ?? shape.heading}>
      {rows.map((n) => (
        <li key={n}>
          <span>{n}</span>
          {shape.first === undefined ? null : <button type="button">{`${shape.first} ${n}`}</button>}
          <ConfirmButton
            label={`${shape.verb} ${n}`}
            visibleLabel={shape.verb}
            title={`${shape.verb} this?`}
            description="It goes at once."
            done="Done"
            onConfirm={actions.get(n) ?? noAction}
          />
        </li>
      ))}
    </ul>
  );
  let shown: ReactNode = list;
  if (rows.length === 0) shown = null;
  else if (shape.listHeading !== undefined) {
    shown = (
      <>
        <h3>{shape.listHeading}</h3>
        {list}
      </>
    );
  }
  return (
    <>
      <section aria-labelledby="list-title">
        <SectionHeader id="list-title" title={shape.heading} focusable />
        {shown}
      </section>
      <button type="button" onClick={handleRefresh}>
        Refresh the list
      </button>
    </>
  );
}

/** Opens the row action of `name` from the keyboard's point of view (it has focus), and confirms it. */
async function confirm(shape: Screen, name: string): Promise<HTMLElement> {
  const opener = screen.getByRole('button', { name: `${shape.verb} ${name}` });
  opener.focus();
  await act(async () => {
    fireEvent.click(opener);
  });
  const dialog = await screen.findByRole('alertdialog');
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: `${shape.verb} ${name}` }));
  });
  return opener;
}

async function refresh(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Refresh the list' }));
  });
}

/** What has focus, by its accessible name or text. */
function focused(): string {
  const active = document.activeElement;
  return active?.getAttribute('aria-label') ?? active?.textContent ?? '';
}

const CASES = SCREENS.flatMap((shape) =>
  [true, false].flatMap((wide) => (['before', 'after'] as const).map((leaves) => ({ shape, wide, leaves }))),
);

describe('focus after a row leaves Settings', () => {
  afterEach(async () => {
    await sheetsClosed();
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(CASES)(
    '$shape.name: goes to the next row (desktop $wide, the row leaves $leaves the close)',
    async ({ shape, wide, leaves }) => {
      stubViewport(wide);
      render(<SettingsList shape={shape} names={NAMES} result={OK} leaves={leaves} />);
      await confirm(shape, 'One');
      await sheetsClosed();
      await refresh();
      expect(focused()).toBe(firstControl(shape, 'Two'));
      expect(screen.queryByText('One')).toBeNull();
    },
  );

  it.each(CASES)(
    '$shape.name: goes to the section’s heading after the last row (desktop $wide, the row leaves $leaves the close)',
    async ({ shape, wide, leaves }) => {
      stubViewport(wide);
      render(<SettingsList shape={shape} names={NAMES} result={OK} leaves={leaves} />);
      await confirm(shape, 'Two');
      await sheetsClosed();
      await refresh();
      expect([document.activeElement?.tagName, focused()]).toStrictEqual(['H2', shape.heading]);
    },
  );

  it.each(SCREENS)('$name: keeps focus on the row’s button when the action fails', async (shape) => {
    stubViewport(true);
    render(<SettingsList shape={shape} names={NAMES} result={FAILED} leaves="before" />);
    const opener = await confirm(shape, 'One');
    await sheetsClosed();
    expect(document.activeElement).toBe(opener);
  });

  it.each([true, false])('keeps focus on the row’s button when cancelled (desktop %s)', async (wide) => {
    stubViewport(wide);
    render(<SettingsList shape={DEVICES} names={NAMES} result={OK} leaves="before" />);
    const opener = screen.getByRole('button', { name: 'Revoke One' });
    opener.focus();
    await act(async () => {
      fireEvent.click(opener);
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    });
    await sheetsClosed();
    expect(document.activeElement).toBe(opener);
  });
});
