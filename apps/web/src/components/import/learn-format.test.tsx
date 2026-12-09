// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/lib/data/result';
import { deferred } from '@/lib/testing/deferred';
import { LearnFormat } from './learn-format';
import { StatementDropzone } from './statement-dropzone';

const ACCOUNT = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample savings' };
const OTHER = { id: '00000000-0000-4000-8000-000000000002', name: 'Sample card' };
const ONE = { accounts: [ACCOUNT] };
const TWO = { accounts: [ACCOUNT, OTHER] };
const NONE = { accounts: [] };

function statementFile(): File {
  return new File(['Date,Narration,Debit,Credit,Balance\n'], 'sample-bank-nov.csv', { type: 'text/csv' });
}

function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

describe('<LearnFormat> (a layout Nett has not read: learn it once, D-131)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says what goes to OpenAI before anything is sent', () => {
    render(<LearnFormat file={statementFile()} offer={ONE} onCancel={vi.fn<() => void>()} />);
    expect(screen.getByRole('heading', { name: 'Nett hasn’t read this layout before' })).toBeDefined();
    expect(
      screen.getByText(/every digit replaced, so no amount, balance, date or account number leaves Nett/u),
    ).toBeDefined();
  });

  it('learns for the one account there is, showing the learning progress, and shows a refusal', async () => {
    const run = deferred<ActionResult<never>>();
    const learnAction = vi.fn<(data: FormData) => Promise<ActionResult<never>>>(async () => run.promise);
    render(
      <LearnFormat
        file={statementFile()}
        offer={ONE}
        onCancel={vi.fn<() => void>()}
        learnAction={learnAction}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Learn this layout' }));
    });
    const sent = learnAction.mock.calls[0]?.[0];
    expect(sent?.get('accountId')).toBe(ACCOUNT.id);
    expect(screen.getByRole('progressbar', { name: 'Learning this format' })).toBeDefined();
    await act(async () => {
      run.resolve({
        ok: false,
        error: {
          code: 'ai_unavailable',
          title: 'Nett couldn’t learn this layout now',
          message: 'Synthetic.',
          retryable: false,
        },
      });
      await run.promise;
    });
    await expect(screen.findByText('Nett couldn’t learn this layout now')).resolves.toBeDefined();
  });

  it('waits for the account when there are several', () => {
    render(<LearnFormat file={statementFile()} offer={TWO} onCancel={vi.fn<() => void>()} />);
    expect(screen.getByRole('button', { name: 'Learn this layout' }).hasAttribute('disabled')).toBe(true);
  });

  it('asks for an account first when there is none, and goes back on request', () => {
    const onCancel = vi.fn<() => void>();
    render(<LearnFormat file={statementFile()} offer={NONE} onCancel={onCancel} />);
    expect(screen.getByText(/Add the account this statement is for in Settings/u)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Learn this layout' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another file' }));
    expect(onCancel).toHaveBeenCalledWith(expect.anything());
  });
});

describe('<StatementDropzone> with an offer to learn', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('hands the file and the offer on instead of a problem', async () => {
    viewport(true);
    const importAction = vi.fn<(data: FormData) => Promise<ActionResult<{ learn: typeof ONE }>>>(
      async () => ({
        ok: true,
        data: { learn: ONE },
      }),
    );
    const onLearnOffer = vi.fn<(file: File, offer: { accounts: { id: string; name: string }[] }) => void>();
    render(
      <StatementDropzone initialProblem={null} importAction={importAction} onLearnOffer={onLearnOffer} />,
    );
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Statement file'), { target: { files: [statementFile()] } });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Import statement' }));
    });
    expect(onLearnOffer.mock.calls[0]?.[1]).toStrictEqual({ accounts: [ACCOUNT] });
    expect(onLearnOffer.mock.calls[0]?.[0].name).toBe('sample-bank-nov.csv');
  });
});
