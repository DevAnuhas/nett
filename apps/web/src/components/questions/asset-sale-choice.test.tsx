// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PickerAnswer } from '@/lib/questions/answers';
import { AssetSaleChoice } from './asset-sale-choice';

/** Records every pick, for one test. */
function recorder() {
  const picks: [PickerAnswer, boolean, string][] = [];
  const onPick = (custom: PickerAnswer, saveAsRule: boolean, label: string): void => {
    picks.push([custom, saveAsRule, label]);
  };
  return { picks, onPick };
}

describe('<AssetSaleChoice> ("Sold something" in the picker for money in)', () => {
  afterEach(() => {
    cleanup();
  });

  it('is a button named "Sold something", described as not income', () => {
    const { onPick } = recorder();
    render(<AssetSaleChoice onPick={onPick} />);
    const button = screen.getByRole('button', { name: 'Sold something' });
    expect(screen.getByText(/Not income/u).id).toBe(button.getAttribute('aria-describedby'));
  });

  it('answers with the asset_sale custom answer and its label, never as a rule', () => {
    const { picks, onPick } = recorder();
    render(<AssetSaleChoice onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sold something' }));
    expect(picks).toStrictEqual([[{ type: 'asset_sale' }, false, 'Sold something']]);
  });
});
