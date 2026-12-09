// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEARNING_SENT } from '@nett/core/ai-disclosure.ts';
import type { ImportStep, LearnStep } from '@/lib/actions/imports';
import type { ActionResult } from '@/lib/data/result';
import type { StatementFiles } from '@/lib/import/statement-file';
import { deferred } from '@/lib/testing/deferred';
import { LearnFormat } from './learn-format';
import { StatementDropzone } from './statement-dropzone';

/** The picker as it is while PDFs aren't read (no learning, no saved PDF layout). */
const SPREADSHEETS_ONLY: StatementFiles = Object.freeze({ pdf: false });

const ACCOUNT = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample savings' };
const OTHER = { id: '00000000-0000-4000-8000-000000000002', name: 'Sample card' };
const ONE = { accounts: [ACCOUNT], relearn: false };
const TWO = { accounts: [ACCOUNT, OTHER], relearn: false };
const NONE = { accounts: [], relearn: false };
const AGAIN = { accounts: [ACCOUNT], relearn: true };

type LearnAction = (data: FormData) => Promise<ActionResult<LearnStep>>;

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

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

describe('<LearnFormat> (a layout Nett has not read: learn it once, D-131)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says what goes to OpenAI in the disclosure’s own words', () => {
    render(<LearnFormat password={null} file={statementFile()} offer={ONE} onCancel={vi.fn<() => void>()} />);
    expect(screen.getByRole('heading', { name: 'Nett hasn’t read this layout before' })).toBeDefined();
    expect(screen.getByText(LEARNING_SENT.statements)).toBeDefined();
  });

  it('learns for the one account there is, showing the learning progress, and shows a refusal', async () => {
    const run = deferred<ActionResult<LearnStep>>();
    const learnAction = vi.fn<LearnAction>(async () => run.promise);
    render(
      <LearnFormat
        password={null}
        file={statementFile()}
        offer={ONE}
        onCancel={vi.fn<() => void>()}
        learnAction={learnAction}
      />,
    );
    await click('Learn this layout');
    const sent = learnAction.mock.calls[0]?.[0];
    expect([sent?.get('accountId'), sent?.get('relearn')]).toStrictEqual([ACCOUNT.id, null]);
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

  it('learns a failing layout again when the person asks', async () => {
    const learnAction = vi.fn<LearnAction>(async () => ({ ok: true, data: { chooseDates: true } }));
    render(
      <LearnFormat
        password={null}
        file={statementFile()}
        offer={AGAIN}
        onCancel={vi.fn<() => void>()}
        learnAction={learnAction}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'This file doesn’t check out with the layout Nett learned' }),
    ).toBeDefined();
    await click('Learn this layout again');
    expect(learnAction.mock.calls[0]?.[0].get('relearn')).toBe('1');
  });

  it('asks day first or month first when the dates read two ways, then sends the answer', async () => {
    const learnAction = vi.fn<LearnAction>(async () => ({ ok: true, data: { chooseDates: true } }));
    render(
      <LearnFormat
        password={null}
        file={statementFile()}
        offer={ONE}
        onCancel={vi.fn<() => void>()}
        learnAction={learnAction}
      />,
    );
    await click('Learn this layout');
    expect(
      screen.getByRole('heading', { name: 'How does sample-bank-nov.csv write its dates?' }),
    ).toBeDefined();
    await click('Month first (12/31)');
    expect(learnAction.mock.calls[1]?.[0].get('dateOrder')).toBe('month_first');
  });

  it('asks whether a card’s balance is owed, and sends that answer with the date answer given before', async () => {
    const question = 'Is Rs 2,250.00 what you owe on this card?';
    const learnAction = vi
      .fn<LearnAction>()
      .mockResolvedValueOnce({ ok: true, data: { chooseDates: true } })
      .mockResolvedValueOnce({ ok: true, data: { chooseOwed: { question } } })
      .mockResolvedValue({ ok: true, data: { chooseOwed: { question } } });
    render(
      <LearnFormat
        password={null}
        file={statementFile()}
        offer={ONE}
        onCancel={vi.fn<() => void>()}
        learnAction={learnAction}
      />,
    );
    await click('Learn this layout');
    await click('Day first (31/12)');
    expect(screen.getByRole('heading', { name: question })).toBeDefined();
    await click('Yes, I owe this');
    const sent = learnAction.mock.calls[2]?.[0];
    expect([sent?.get('dateOrder'), sent?.get('cardOwed')]).toStrictEqual(['day_first', 'yes']);
  });

  it('moves focus to the question when it replaces the progress view', async () => {
    const learnAction = vi.fn<LearnAction>(async () => ({ ok: true, data: { chooseDates: true } }));
    render(
      <LearnFormat
        password={null}
        file={statementFile()}
        offer={ONE}
        onCancel={vi.fn<() => void>()}
        learnAction={learnAction}
      />,
    );
    await click('Learn this layout');
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'How does sample-bank-nov.csv write its dates?' }),
    );
  });

  it('waits for the account when there are several, and asks for one when there is none', () => {
    render(<LearnFormat password={null} file={statementFile()} offer={TWO} onCancel={vi.fn<() => void>()} />);
    expect(screen.getByRole('button', { name: 'Learn this layout' }).hasAttribute('disabled')).toBe(true);
    cleanup();
    const onCancel = vi.fn<() => void>();
    render(<LearnFormat password={null} file={statementFile()} offer={NONE} onCancel={onCancel} />);
    expect(screen.getByText(/Add the account this statement is for in Settings/u)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Choose another file' }));
    expect(onCancel).toHaveBeenCalledWith(expect.anything());
  });
});

describe('<StatementDropzone> with a step', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('hands the file and the step on instead of a problem', async () => {
    viewport(true);
    const importAction = vi.fn<(data: FormData) => Promise<ActionResult<ImportStep>>>(async () => ({
      ok: true,
      data: { learn: ONE },
    }));
    const onStep = vi.fn<(file: File, step: ImportStep) => void>();
    render(
      <StatementDropzone
        files={SPREADSHEETS_ONLY}
        initialProblem={null}
        importAction={importAction}
        onStep={onStep}
      />,
    );
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Statement file'), { target: { files: [statementFile()] } });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Import statement' }));
    });
    expect(onStep.mock.calls[0]?.[1]).toStrictEqual({ learn: ONE });
    expect(onStep.mock.calls[0]?.[0].name).toBe('sample-bank-nov.csv');
  });
});
