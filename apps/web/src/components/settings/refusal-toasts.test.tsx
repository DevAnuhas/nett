// @vitest-environment happy-dom
/**
 * A refusal while adding a device or creating an agent token shows in a toast that keeps its
 * amounts whole: both go through problemToast (lib/feedback), never sonner directly.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/sonner';
// oxlint-disable-next-line import/no-namespace -- spy on the already-loaded action without replacing its module
import * as actions from '@/lib/actions/settings';
import { dismissToasts, REFUSAL_AMOUNTS, refusalToastRuns, refusalWithAmounts } from '@/lib/feedback/testing';
import { AddDevice } from './add-device';
import { AgentTokenForm } from './agent-token-form';

function noop(): void {
  // Nothing is created: the action refuses.
}

/** Types `value` into the field named `name`, then presses the button named `submit`. */
async function submit(name: string, value: string, button: string): Promise<void> {
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: button }));
  });
}

describe('settings refusals in a toast', () => {
  afterEach(async () => {
    await dismissToasts();
    cleanup();
    vi.restoreAllMocks();
  });

  it('adding a device keeps the amounts in its refusal whole', async () => {
    vi.spyOn(actions, 'createDeviceAction').mockResolvedValue(refusalWithAmounts());
    render(<Toaster />);
    render(<AddDevice />);
    fireEvent.click(screen.getByRole('button', { name: 'Add device' }));
    await submit('Device name', 'Sample phone', 'Create device token');
    await expect(refusalToastRuns()).resolves.toStrictEqual(REFUSAL_AMOUNTS);
  });

  it('creating an agent token keeps the amounts in its refusal whole', async () => {
    vi.spyOn(actions, 'createAgentTokenAction').mockResolvedValue(refusalWithAmounts());
    render(<Toaster />);
    render(<AgentTokenForm onCreated={noop} />);
    await submit('Token name', 'Sample agent', 'Create token');
    await expect(refusalToastRuns()).resolves.toStrictEqual(REFUSAL_AMOUNTS);
  });
});
