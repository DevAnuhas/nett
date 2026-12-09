// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/lib/data/result';
import type { StatementFiles } from '@/lib/import/statement-file';
import { deferred } from '@/lib/testing/deferred';
import { StatementDropzone } from './statement-dropzone';

/** The picker as it is while PDFs aren't read (no learning, no saved PDF layout). */
const SPREADSHEETS_ONLY: StatementFiles = Object.freeze({ pdf: false });

/** matchMedia answering the 768 px query: true is the desktop dialog, false the phone sheet. */
function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

function statementFile(): File {
  return new File(['Date,Description,Amount\n'], 'synthetic-nov.csv', { type: 'text/csv' });
}

/** Ends a held import with a refusal and waits for the picker to come back. Every test that starts
 * an import settles it: React entangles async transitions, so one left pending holds the next. */
async function refuse(upload: ReturnType<typeof deferred<ActionResult<never>>>): Promise<void> {
  await act(async () => {
    upload.resolve({
      ok: false,
      error: { code: 'invalid_input', title: 'Not imported', message: 'Synthetic.', retryable: false },
    });
    await upload.promise;
  });
  await screen.findByRole('button', { name: 'Choose a file' });
}

async function pick(file: File): Promise<void> {
  const input = screen.getByLabelText('Statement file');
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
}

describe('<StatementDropzone> (an import asks first, then shows its progress)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the file and the progress bar, not the picker, while the confirmed import runs', async () => {
    viewport(true);
    const upload = deferred<ActionResult<never>>();
    const importAction = vi.fn<(data: FormData) => Promise<ActionResult<never>>>(async () => upload.promise);
    render(<StatementDropzone files={SPREADSHEETS_ONLY} initialProblem={null} importAction={importAction} />);
    await pick(statementFile());
    const sheet = await screen.findByRole('alertdialog', { name: 'Import this statement?' });
    expect(sheet.textContent).toContain('synthetic-nov.csv');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Import statement' }));
    });
    expect(importAction.mock.calls).toStrictEqual([[expect.any(FormData)]]);
    expect(
      screen.getByRole('progressbar', { name: 'Importing the statement' }).closest('[aria-busy]')
        ?.textContent,
    ).toContain('synthetic-nov.csv');
    expect(screen.queryByRole('button', { name: 'Choose a file' })).toBeNull();
    await refuse(upload);
  });

  it('brings the picker back with the problem when the import is refused', async () => {
    viewport(true);
    const upload = deferred<ActionResult<never>>();
    const importAction = vi.fn<(data: FormData) => Promise<ActionResult<never>>>(async () => upload.promise);
    render(<StatementDropzone files={SPREADSHEETS_ONLY} initialProblem={null} importAction={importAction} />);
    await pick(statementFile());
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Import statement' }));
    });
    await refuse(upload);
    expect(screen.getByText('Not imported')).toBeDefined();
    expect(screen.getByText('Synthetic.')).toBeDefined();
  });

  it('imports nothing when the sheet is cancelled', async () => {
    viewport(true);
    const importAction = vi.fn<(data: FormData) => Promise<ActionResult<never>>>();
    render(<StatementDropzone files={SPREADSHEETS_ONLY} initialProblem={null} importAction={importAction} />);
    await pick(statementFile());
    await screen.findByRole('alertdialog', { name: 'Import this statement?' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(importAction).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Choose a file' })).toBeDefined();
  });
});
