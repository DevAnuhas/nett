// @vitest-environment happy-dom
// oxlint-disable import/max-dependencies -- one file follows the password through every component that carries it
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportStep, LearnStep } from '@/lib/actions/imports';
import type { ActionResult } from '@/lib/data/result';
import type { StatementFiles } from '@/lib/import/statement-file';
import { focusReturned, stubViewport } from '@/lib/testing/sheet';
import { ChooseAccount } from './choose-account';
import { LearnFormat } from './learn-format';
import { PdfPassword } from './pdf-password';
import { StatementDropzone } from './statement-dropzone';
import { StatementImport } from './statement-import';

const ACCOUNT = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample savings' };
const LOCKED = 'This PDF is locked with a password. Enter it to import the statement.';
const WRONG = 'That password didn’t open this PDF.';
/** A synthetic password. */
const PASSWORD = 'Sample-Pass-2026';
const WITH_PDFS: StatementFiles = Object.freeze({ pdf: true });
const SPREADSHEETS_ONLY: StatementFiles = Object.freeze({ pdf: false });

const ASKED = Object.freeze({ wrong: false, message: LOCKED });
const ASKED_AGAIN = Object.freeze({ wrong: true, message: WRONG });
/** The first ask again, as a new object: the same answer. */
const ASKED_AS_NEW = Object.freeze({ ...ASKED });
const OFFER = Object.freeze({ accounts: [ACCOUNT], relearn: false });
const ACCOUNTS = Object.freeze([ACCOUNT]);

type ImportAction = (data: FormData) => Promise<ActionResult<ImportStep>>;

function lockedFile(): File {
  return new File(['%PDF-1.7\n'], 'sample-bank-nov.pdf', { type: 'application/pdf' });
}

function field(): HTMLInputElement {
  const input = screen.getByLabelText('PDF password');
  if (!(input instanceof HTMLInputElement)) throw new TypeError('the password field is not an input');
  return input;
}

function type(value: string): void {
  fireEvent.change(field(), { target: { value } });
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

/** Picks a PDF in the dropzone, as the person's picker takes files. */
function pick(files: StatementFiles): void {
  stubViewport(true);
  render(<StatementDropzone files={files} initialProblem={null} />);
  const input = screen.getByLabelText('Statement file');
  fireEvent.change(input, { target: { files: [lockedFile()] } });
}

/** An import action that answers each call with the next of `steps`, in order. */
function answering(...steps: ImportStep[]): ReturnType<typeof vi.fn<ImportAction>> {
  const queue = [...steps];
  return vi.fn<ImportAction>(async () => {
    const step = queue.shift();
    if (step === undefined) throw new Error('no more answers');
    return { ok: true, data: step };
  });
}

async function open(password: string): Promise<void> {
  type(password);
  await click('Open');
}

describe('locked PDFs on the web', () => {
  // Every test unmounts what it rendered and undoes its stubs. The import dialog's focus scope
  // (Radix) gives focus back a task after it unmounts: let it land here, never in the next test.
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  describe('<PdfPassword> (a locked PDF: its password, for this upload only)', () => {
    it('asks in the server’s words, with a field no browser or password manager offers to save', () => {
      render(
        <PdfPassword
          file={lockedFile()}
          step={ASKED}
          onStep={vi.fn<(file: File, step: ImportStep, password: string) => void>()}
          onCancel={vi.fn<() => void>()}
        />,
      );
      expect(screen.getByText(LOCKED)).toBeDefined();
      const input = field();
      expect([input.type, input.autocomplete, input.closest('form')]).toStrictEqual([
        'password',
        'off',
        null,
      ]);
      expect(
        ['data-1p-ignore', 'data-lpignore', 'data-bwignore'].map((a) => input.getAttribute(a)),
      ).toStrictEqual(['true', 'true', 'true']);
      expect(document.activeElement).toBe(input);
    });

    it('opens nothing until a password is typed, then sends the file with it and hands on the next step', async () => {
      const next: ImportStep = { learn: { accounts: [ACCOUNT], relearn: false } };
      const importAction = vi.fn<ImportAction>(async () => ({ ok: true, data: next }));
      const onStep = vi.fn<(file: File, step: ImportStep, password: string) => void>();
      const file = lockedFile();
      render(
        <PdfPassword
          file={file}
          step={ASKED}
          onStep={onStep}
          onCancel={vi.fn<() => void>()}
          importAction={importAction}
        />,
      );
      expect(screen.getByRole('button', { name: 'Open' }).hasAttribute('disabled')).toBe(true);
      type(PASSWORD);
      await click('Open');
      const sent = importAction.mock.calls[0]?.[0];
      expect([sent?.get('statement'), sent?.get('pdfPassword')]).toStrictEqual([file, PASSWORD]);
      expect(onStep.mock.calls).toStrictEqual([[file, next, PASSWORD]]);
    });

    it('sends with Enter, and says so when the password didn’t open the file', async () => {
      const importAction = vi.fn<ImportAction>(async () => ({
        ok: true,
        data: { password: { wrong: true, message: WRONG } },
      }));
      const onStep = vi.fn<(file: File, step: ImportStep, password: string) => void>();
      const { rerender } = render(
        <PdfPassword
          file={lockedFile()}
          step={ASKED}
          onStep={onStep}
          onCancel={vi.fn<() => void>()}
          importAction={importAction}
        />,
      );
      type('Sample-Pass-2025');
      await act(async () => {
        fireEvent.keyDown(field(), { key: 'Enter' });
      });
      expect(importAction.mock.calls.map(([sent]) => sent.get('pdfPassword'))).toStrictEqual([
        'Sample-Pass-2025',
      ]);
      rerender(
        <PdfPassword
          key="again"
          file={lockedFile()}
          step={ASKED_AGAIN}
          onStep={onStep}
          onCancel={vi.fn<() => void>()}
          importAction={importAction}
        />,
      );
      expect([
        screen.getByText(WRONG) !== null,
        field().value,
        field().getAttribute('aria-invalid'),
      ]).toStrictEqual([true, '', 'true']);
    });
  });

  describe('<PdfPassword> focus', () => {
    it('leaves focus where the person moved it when the screen renders again with the same answer', () => {
      // Focus goes to the field when it is attached, never on every render: a re-render with the same
      // step doesn't take focus back from the button the person tabbed to.
      const file = lockedFile();
      const onStep = vi.fn<(file: File, step: ImportStep, password: string) => void>();
      const onCancel = vi.fn<() => void>();
      const { rerender } = render(
        <PdfPassword file={file} step={ASKED} onStep={onStep} onCancel={onCancel} />,
      );
      const other = screen.getByRole('button', { name: 'Choose another file' });
      other.focus();
      rerender(<PdfPassword file={file} step={ASKED_AS_NEW} onStep={onStep} onCancel={onCancel} />);
      expect(document.activeElement).toBe(other);
    });

    it('returns focus to the field when the same attempt comes back with a problem', async () => {
      // No new step, so no remount: the field comes back after the progress screen and takes focus,
      // though the click had moved focus to the button.
      const importAction = vi.fn<ImportAction>(async () => ({
        ok: false,
        error: { code: 'unexpected', title: 'Nothing was imported', message: 'Synthetic.', retryable: true },
      }));
      render(
        <PdfPassword
          file={lockedFile()}
          step={ASKED}
          onStep={vi.fn<(file: File, step: ImportStep, password: string) => void>()}
          onCancel={vi.fn<() => void>()}
          importAction={importAction}
        />,
      );
      type(PASSWORD);
      screen.getByRole('button', { name: 'Open' }).focus();
      await click('Open');
      expect([
        screen.getByText('Nothing was imported') !== null,
        document.activeElement === field(),
      ]).toStrictEqual([true, true]);
    });
  });

  describe('the password through the later steps of the same upload', () => {
    it('goes with the file when the layout is learned', async () => {
      const learnAction = vi.fn<(data: FormData) => Promise<ActionResult<LearnStep>>>(async () => ({
        ok: true,
        data: { chooseDates: true },
      }));
      render(
        <LearnFormat
          file={lockedFile()}
          password={PASSWORD}
          offer={OFFER}
          onCancel={vi.fn<() => void>()}
          learnAction={learnAction}
        />,
      );
      await click('Learn this layout');
      expect(learnAction.mock.calls[0]?.[0].get('pdfPassword')).toBe(PASSWORD);
    });

    it('goes with the file when the account is chosen, and not at all without one', async () => {
      const importAction = vi.fn<ImportAction>(async () => ({
        ok: false,
        error: { code: 'invalid_input', title: 'Synthetic', message: 'Synthetic.', retryable: false },
      }));
      render(
        <ChooseAccount
          file={lockedFile()}
          password={PASSWORD}
          accounts={ACCOUNTS}
          onCancel={vi.fn<() => void>()}
          importAction={importAction}
        />,
      );
      await click('Import into this account');
      expect(importAction.mock.calls[0]?.[0].get('pdfPassword')).toBe(PASSWORD);
    });
  });

  describe('<StatementDropzone> and PDFs', () => {
    it('takes a PDF when this person’s PDFs are read, and offers PDFs in the picker', () => {
      pick(WITH_PDFS);
      expect(screen.getByRole('heading', { name: 'Import this statement?' })).toBeDefined();
      expect(screen.getByLabelText('Statement file').getAttribute('accept')).toContain('application/pdf');
    });

    it('refuses a PDF in today’s words while PDFs aren’t read', () => {
      pick(SPREADSHEETS_ONLY);
      expect(
        screen.getByText(
          'A .pdf file is not a statement export. Use the CSV or XLSX your bank lets you download.',
        ),
      ).toBeDefined();
    });
  });

  describe('<StatementImport> with a locked PDF', () => {
    it('starts every wrong attempt afresh: the field empty and focused, the words announced', async () => {
      stubViewport(true);
      const wrong = { password: ASKED_AGAIN };
      const importAction = answering({ password: ASKED }, wrong, wrong);
      render(<StatementImport initialProblem={null} files={WITH_PDFS} importAction={importAction} />);
      fireEvent.change(screen.getByLabelText('Statement file'), { target: { files: [lockedFile()] } });
      await click('Import statement');
      await open('Sample-Pass-2025');
      await open('Sample-Pass-2024');
      expect([
        field().value,
        document.activeElement === field(),
        screen.getByRole('alert').textContent,
      ]).toStrictEqual(['', true, WRONG]);
      expect(field().getAttribute('aria-describedby')).toBe('pdf-password-message pdf-password-note');
    });
  });
});
