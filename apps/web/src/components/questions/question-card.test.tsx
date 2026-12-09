// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuestionCard as QuestionCardData } from '@nett/server/contracts.ts';
import { QuestionCard } from './question-card';

const BANK = '00000000-0000-4000-8000-000000000001';

/** An unsure bank message as the server asks it (D-132): opaque actions, no Something else. */
const SMS_UNSURE: QuestionCardData = {
  provenance: 'none',
  preselectedOptionId: null,
  proposal: null,
  id: '00000000-0000-4000-8000-0000000000aa',
  kind: 'sms_unsure',
  prompt: 'A bank text said Rs 640.00 on Sample savings. What was it?',
  detail: 'From SAMPLEBNK on 16 Nov. Nett couldn’t read all of it.',
  options: [
    {
      id: 'o1',
      label: 'Rs 640.00 out of Sample savings',
      action: { type: 'sms_out', accountId: BANK },
      rulable: false,
    },
    {
      id: 'i1',
      label: 'Rs 640.00 into Sample savings',
      action: { type: 'sms_in', accountId: BANK },
      rulable: false,
    },
    { id: 'n', label: 'Not a payment', action: { type: 'sms_dismiss' }, rulable: false },
  ],
  bestOptionId: 'o1',
  amount: { minor: 64_000, currency: 'LKR' },
  urgent: false,
  transaction: null,
  createdAt: '2026-11-16T04:00:00.000Z',
};

describe('<QuestionCard> for an unsure bank message', () => {
  afterEach(() => {
    cleanup();
  });

  it('offers each answer as written, and no Something else', () => {
    render(
      <QuestionCard
        question={SMS_UNSURE}
        selectedIndex={0}
        showShortcuts={false}
        disabled={false}
        onChoose={vi.fn<(id: string) => void>()}
        onSomethingElse={vi.fn<() => void>()}
        onCashCount={vi.fn<(id: string, minor: number) => void>()}
      />,
    );
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toStrictEqual([
      expect.stringContaining('Rs 640.00 out of Sample savings'),
      expect.stringContaining('Rs 640.00 into Sample savings'),
      expect.stringContaining('Not a payment'),
    ]);
  });

  it('answers by option id', () => {
    const onChoose = vi.fn<(id: string) => void>();
    render(
      <QuestionCard
        question={SMS_UNSURE}
        selectedIndex={0}
        showShortcuts={false}
        disabled={false}
        onChoose={onChoose}
        onSomethingElse={vi.fn<() => void>()}
        onCashCount={vi.fn<(id: string, minor: number) => void>()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Not a payment/u }));
    expect(onChoose).toHaveBeenCalledWith('n');
  });
});
