// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MCP_URL } from '@/lib/site';
import { CopyAddress } from './copy-address';

/** Gives this test's page a clipboard that answers as told, and says what was written to it. */
function clipboard(answer: 'ok' | 'refused'): { written: string[] } {
  const written: string[] = [];
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        written.push(text);
        if (answer === 'refused') throw new Error('refused');
      },
    },
  });
  return { written };
}

describe('the server address', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the one address, as text anyone can select', () => {
    clipboard('ok');
    render(<CopyAddress value={MCP_URL} />);
    expect(screen.getByText(MCP_URL).tagName).toBe('CODE');
  });

  it('copies it on a press, and says so', async () => {
    const { written } = clipboard('ok');
    render(<CopyAddress value={MCP_URL} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
    await waitFor(() => {
      expect(screen.getByRole('button').textContent).toBe('Copied');
    });
    expect(written).toStrictEqual([MCP_URL]);
  });

  it('says what to do instead when the browser refuses', async () => {
    clipboard('refused');
    render(<CopyAddress value={MCP_URL} />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => {
      expect(screen.getByRole('button').textContent).toBe('Select the address and copy it');
    });
  });

  it('goes back to "Copy address" once the reader moves on', async () => {
    clipboard('ok');
    render(<CopyAddress value={MCP_URL} />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => {
      expect(screen.getByRole('button').textContent).toBe('Copied');
    });
    fireEvent.blur(screen.getByRole('button'));
    expect(screen.getByRole('button').textContent).toBe('Copy address');
  });

  it('announces the change to a screen reader, and never submits anything', () => {
    clipboard('ok');
    render(<CopyAddress value={MCP_URL} />);
    const button = screen.getByRole('button');
    expect([
      button.getAttribute('type'),
      button.querySelector('[aria-live="polite"]') !== null,
    ]).toStrictEqual(['button', true]);
  });
});
