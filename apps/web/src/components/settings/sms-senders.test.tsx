// @vitest-environment happy-dom
/**
 * A bank's SMS sender, bound to one of the person's accounts (D-132): for a bank Nett has no plug-in
 * for, Nett stores and reads only the messages of a sender the person added. The list shows each
 * sender as stored, with its account's name; the form sends what was typed and the chosen account,
 * and shows the server's refusal in its own words. Nothing of it shows in the public demo.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SmsSender } from '@nett/server/formats.ts';
import type { Loaded } from '@/lib/data/load';
import type { ActionResult } from '@/lib/data/result';
import type { SmsSendersView } from '@/lib/settings/sms-senders';
import { sheetsClosed, stubViewport } from '@/lib/testing/sheet';
import { SmsSenders } from './sms-senders';

const SAVINGS = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample savings' };
const CARD = { id: '00000000-0000-4000-8000-000000000002', name: 'Sample card' };
const OLD = '00000000-0000-4000-8000-000000000003';

const BOUND = {
  sender: 'SAMPLEBNK',
  accountId: SAVINGS.id,
  accountName: SAVINGS.name,
  archived: false,
};
const ARCHIVED = { sender: 'OLDBNK', accountId: OLD, accountName: 'Old sample account', archived: true };

type BindAction = (input: unknown) => Promise<ActionResult<SmsSender>>;
type UnbindAction = (sender: unknown) => Promise<ActionResult<null>>;

function loaded(view: SmsSendersView): Loaded<SmsSendersView> {
  return { ok: true, data: view };
}

function failed(): Loaded<SmsSendersView> {
  return {
    ok: false,
    error: {
      code: 'unexpected',
      title: 'Something went wrong',
      message: 'Nett could not finish this. Try again in a moment.',
      retryable: true,
    },
  };
}

/** ErrorState's Try again refreshes through the app router. */
function testRouter() {
  return {
    back: vi.fn<() => void>(),
    forward: vi.fn<() => void>(),
    refresh: vi.fn<() => void>(),
    hmrRefresh: vi.fn<() => void>(),
    push: vi.fn<() => void>(),
    replace: vi.fn<() => void>(),
    prefetch: vi.fn<() => void>(),
    bfcacheId: 'sample-cache',
  };
}

function binder(result: ActionResult<SmsSender>) {
  return vi.fn<BindAction>(async () => result);
}

function unbinder() {
  return vi.fn<UnbindAction>(async () => ({ ok: true, data: null }));
}

function typeSender(value: string): void {
  fireEvent.change(screen.getByRole('textbox', { name: 'Sender' }), { target: { value } });
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

async function chooseAccount(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Account' }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name }));
  });
}

/** Each listed sender's row, as text. */
function rows(): string[] {
  const list = screen.queryByRole('list', { name: 'Bank senders' });
  if (list === null) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.querySelector('span')?.textContent ?? '');
}

describe('<SmsSenders> (a bank’s sender, bound to an account, D-132)', () => {
  afterEach(async () => {
    await sheetsClosed();
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists each sender as stored with its account’s name, says which account is archived, and offers Remove', () => {
    stubViewport(true);
    render(
      <SmsSenders
        loaded={loaded({ senders: [ARCHIVED, BOUND], accounts: [SAVINGS] })}
        demo={false}
        bindAction={binder({ ok: true, data: { sender: 'X', accountId: SAVINGS.id } })}
        unbindAction={unbinder()}
      />,
    );
    expect(rows()).toStrictEqual(['OLDBNKOld sample account (archived)', 'SAMPLEBNKSample savings']);
    expect(screen.getByRole('button', { name: 'Remove sender SAMPLEBNK' }).textContent).toBe('Remove');
    expect(screen.getByRole('button', { name: 'Remove sender OLDBNK' })).toBeDefined();
  });

  it('explains itself in one line', () => {
    stubViewport(true);
    render(<SmsSenders loaded={loaded({ senders: [], accounts: [SAVINGS] })} demo={false} />);
    expect(
      screen.getByText(
        'For a bank Nett can’t read yet, add the name or number its messages come from, and the account they’re for. Nett stores messages only from banks it knows and senders you add.',
      ),
    ).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Bank senders' })).toBeNull();
  });

  it('adds a sender for the one account there is, sending what was typed, and lists the stored form', async () => {
    stubViewport(true);
    const bindAction = binder({ ok: true, data: { sender: 'SAMPLEBNK', accountId: SAVINGS.id } });
    render(
      <SmsSenders
        loaded={loaded({ senders: [], accounts: [SAVINGS] })}
        demo={false}
        bindAction={bindAction}
        unbindAction={unbinder()}
      />,
    );
    typeSender('sample bnk');
    await click('Add sender');
    expect(bindAction).toHaveBeenCalledWith({ sender: 'sample bnk', accountId: SAVINGS.id });
    expect(rows()).toStrictEqual(['SAMPLEBNKSample savings']);
    expect(screen.getByRole('textbox', { name: 'Sender' })).toHaveProperty('value', '');
  });

  it('keeps the server’s order as given and lists an added number last, in its stored form', async () => {
    stubViewport(true);
    const bindAction = binder({ ok: true, data: { sender: '+94770000001', accountId: SAVINGS.id } });
    // Not code-unit order: the server sorts in the database's collation, and the list keeps that.
    render(
      <SmsSenders
        loaded={loaded({ senders: [BOUND, ARCHIVED], accounts: [SAVINGS] })}
        demo={false}
        bindAction={bindAction}
        unbindAction={unbinder()}
      />,
    );
    expect(rows()).toStrictEqual(['SAMPLEBNKSample savings', 'OLDBNKOld sample account (archived)']);
    typeSender('077 000 0001');
    await click('Add sender');
    expect(rows()).toStrictEqual([
      'SAMPLEBNKSample savings',
      'OLDBNKOld sample account (archived)',
      '+94770000001Sample savings',
    ]);
  });

  it('shows the server’s refusal in its own words, keeps what was typed, and clears it on a change', async () => {
    stubViewport(true);
    const bindAction = binder({
      ok: false,
      error: {
        code: 'conflict',
        title: 'Sender not added',
        message: 'This sender is already set up for another account.',
        retryable: true,
      },
    });
    render(
      <SmsSenders
        loaded={loaded({ senders: [], accounts: [SAVINGS] })}
        demo={false}
        bindAction={bindAction}
        unbindAction={unbinder()}
      />,
    );
    typeSender('SAMPLEBNK');
    await click('Add sender');
    expect(screen.getByRole('alert').textContent).toBe('This sender is already set up for another account.');
    expect(screen.getByRole('textbox', { name: 'Sender' })).toHaveProperty('value', 'SAMPLEBNK');
    expect(rows()).toStrictEqual([]);
    typeSender('SAMPLEBNK2');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('removes a sender after the confirmation, by its stored form', async () => {
    stubViewport(true);
    const unbindAction = unbinder();
    render(
      <SmsSenders
        loaded={loaded({ senders: [BOUND], accounts: [SAVINGS] })}
        demo={false}
        bindAction={binder({ ok: true, data: { sender: 'X', accountId: SAVINGS.id } })}
        unbindAction={unbindAction}
      />,
    );
    await click('Remove sender SAMPLEBNK');
    const sheet = await screen.findByRole('alertdialog');
    expect(within(sheet).getByText('Remove this sender?')).toBeDefined();
    await act(async () => {
      fireEvent.click(within(sheet).getByRole('button', { name: 'Remove sender SAMPLEBNK' }));
    });
    await sheetsClosed();
    expect(unbindAction).toHaveBeenCalledWith('SAMPLEBNK');
    expect(rows()).toStrictEqual([]);
  });

  it('takes the refreshed page’s list over its own', () => {
    stubViewport(true);
    const { rerender } = render(
      <SmsSenders loaded={loaded({ senders: [BOUND], accounts: [SAVINGS] })} demo={false} />,
    );
    expect(rows()).toStrictEqual(['SAMPLEBNKSample savings']);
    rerender(<SmsSenders loaded={loaded({ senders: [ARCHIVED], accounts: [SAVINGS] })} demo={false} />);
    expect(rows()).toStrictEqual(['OLDBNKOld sample account (archived)']);
  });

  it('waits for an account when there are several, then sends the one chosen', async () => {
    stubViewport(true);
    const bindAction = binder({ ok: true, data: { sender: 'SAMPLEBNK', accountId: CARD.id } });
    render(
      <SmsSenders
        loaded={loaded({ senders: [], accounts: [CARD, SAVINGS] })}
        demo={false}
        bindAction={bindAction}
        unbindAction={unbinder()}
      />,
    );
    typeSender('SAMPLEBNK');
    expect(screen.getByRole('button', { name: 'Add sender' }).hasAttribute('disabled')).toBe(true);
    await chooseAccount('Sample card');
    await click('Add sender');
    expect(bindAction).toHaveBeenCalledWith({ sender: 'SAMPLEBNK', accountId: CARD.id });
    expect(rows()).toStrictEqual(['SAMPLEBNKSample card']);
  });

  it('asks for a bank account or card first when there is none, and still lets a sender be removed', () => {
    stubViewport(true);
    render(<SmsSenders loaded={loaded({ senders: [ARCHIVED], accounts: [] })} demo={false} />);
    expect(
      screen.getByText('To add a sender, first add the bank account or card its messages are for.'),
    ).toBeDefined();
    expect(screen.queryByRole('textbox', { name: 'Sender' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add sender' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove sender OLDBNK' })).toBeDefined();
  });

  it('says so in place when the senders could not be loaded, and offers no form', () => {
    stubViewport(true);
    const router = testRouter();
    render(
      <AppRouterContext.Provider value={router}>
        <SmsSenders loaded={failed()} demo={false} />
      </AppRouterContext.Provider>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong');
    expect(screen.queryByRole('textbox', { name: 'Sender' })).toBeNull();
  });

  it('shows nothing in the public demo, where Bank SMS capture is off', () => {
    stubViewport(true);
    const { container } = render(
      <SmsSenders loaded={loaded({ senders: [BOUND], accounts: [SAVINGS] })} demo />,
    );
    expect(container.innerHTML).toBe('');
  });
});
