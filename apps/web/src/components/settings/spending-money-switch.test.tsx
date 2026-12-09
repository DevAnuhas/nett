// @vitest-environment happy-dom
/**
 * The spending-money switch on each bank account and wallet in Settings (D-129): it names the
 * account it belongs to, sends the new setting, and goes back with the reason when it is refused.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/lib/data/result';
import { deferred } from '@/lib/testing/deferred';
import { SpendingMoneySwitch } from './spending-money-switch';

const ID = '0b3f1c2e-0030-4000-8000-0000000000b1';

function action(result: ActionResult<null>) {
  return vi.fn<(id: string, isSpendable: boolean) => Promise<ActionResult<null>>>(async () => result);
}

const REFUSED: ActionResult<null> = {
  ok: false,
  error: { code: 'unexpected', title: 'Something went wrong', message: 'Try again.', retryable: true },
};

function control() {
  return screen.getByRole('switch', { name: 'Counts toward Safe to spend for Sample savings' });
}

describe('<SpendingMoneySwitch>', () => {
  /** Saves a test holds open. Each is answered after the test, pass or fail: an async transition
   * left pending would hold up every later one in this worker. */
  const held: ((result: ActionResult<null>) => void)[] = [];

  function heldSave() {
    const saving = deferred<ActionResult<null>>();
    held.push(saving.resolve);
    const onChange = vi.fn<(id: string, isSpendable: boolean) => Promise<ActionResult<null>>>(
      async () => saving.promise,
    );
    return { saving, onChange };
  }

  afterEach(async () => {
    await act(async () => {
      for (const answer of held.splice(0)) answer({ ok: true, data: null });
    });
    cleanup();
    vi.restoreAllMocks();
  });

  it('names the account, shows its setting and sends the new one', async () => {
    const onChange = action({ ok: true, data: null });
    render(<SpendingMoneySwitch accountId={ID} accountName="Sample savings" checked onChange={onChange} />);
    expect(control().getAttribute('aria-checked')).toBe('true');
    await act(async () => {
      await userEvent.setup().click(control());
    });
    expect(onChange).toHaveBeenCalledWith(ID, false);
    expect(control().getAttribute('aria-checked')).toBe('false');
  });

  it('turns an account on', async () => {
    const onChange = action({ ok: true, data: null });
    render(
      <SpendingMoneySwitch accountId={ID} accountName="Sample savings" checked={false} onChange={onChange} />,
    );
    await act(async () => {
      await userEvent.setup().click(control());
    });
    expect(onChange).toHaveBeenCalledWith(ID, true);
    expect(control().getAttribute('aria-checked')).toBe('true');
  });

  it('follows a new setting from the server, such as Plan switching a savings account off', () => {
    const onChange = action({ ok: true, data: null });
    const { rerender } = render(
      <SpendingMoneySwitch accountId={ID} accountName="Sample savings" checked onChange={onChange} />,
    );
    rerender(
      <SpendingMoneySwitch accountId={ID} accountName="Sample savings" checked={false} onChange={onChange} />,
    );
    expect(control().getAttribute('aria-checked')).toBe('false');
  });

  it('keeps keyboard focus on the switch, enabled, while the change saves', async () => {
    const { saving, onChange } = heldSave();
    render(<SpendingMoneySwitch accountId={ID} accountName="Sample savings" checked onChange={onChange} />);
    control().focus();
    await act(async () => {
      await userEvent.setup().keyboard(' ');
    });
    expect([control().hasAttribute('disabled'), control().getAttribute('aria-busy')]).toStrictEqual([
      false,
      'true',
    ]);
    expect(document.activeElement).toBe(control());
    await act(async () => {
      saving.resolve({ ok: true, data: null });
    });
    expect(control().getAttribute('aria-busy')).toBe('false');
    expect(document.activeElement).toBe(control());
  });

  it('takes no second change until the first is answered', async () => {
    const { onChange } = heldSave();
    render(<SpendingMoneySwitch accountId={ID} accountName="Sample savings" checked onChange={onChange} />);
    const user = userEvent.setup();
    control().focus();
    await act(async () => {
      await user.keyboard(' ');
      await user.keyboard(' ');
    });
    expect(onChange.mock.calls).toStrictEqual([[ID, false]]);
    expect(control().getAttribute('aria-checked')).toBe('false');
  });

  it('ties a refusal to the switch, so a screen reader reads the reason with it', async () => {
    render(
      <SpendingMoneySwitch accountId={ID} accountName="Sample savings" checked onChange={action(REFUSED)} />,
    );
    await act(async () => {
      await userEvent.setup().click(control());
    });
    const reason = screen.getByRole('alert');
    expect(control().getAttribute('aria-describedby')?.split(' ')).toContain(reason.id);
    expect(control().getAttribute('aria-invalid')).toBe('true');
  });

  it('goes back and says why when the change is refused', async () => {
    const onChange = action(REFUSED);
    render(<SpendingMoneySwitch accountId={ID} accountName="Sample savings" checked onChange={onChange} />);
    await act(async () => {
      await userEvent.setup().click(control());
    });
    expect(control().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Try again.');
  });
});
