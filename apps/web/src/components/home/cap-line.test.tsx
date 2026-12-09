// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { CapLine } from './cap-line';

const CAP = { minor: 1_234_567_890, currency: 'LKR' };

describe('<CapLine>', () => {
  afterEach(() => {
    cleanup();
  });

  it('says the cap with the amount kept whole on one line', () => {
    const { container } = render(<CapLine limit={CAP} over={false} />);
    expect(container.textContent).toBe('Of a Rs 12,345,678.90 cap');
    expect(container.querySelector('.nett-amount')?.textContent).toBe('Rs 12,345,678.90');
  });

  it('says when spending is over the cap, in the attention colour', () => {
    const { container } = render(<CapLine limit={CAP} over />);
    expect(container.textContent).toBe('Over the Rs 12,345,678.90 cap');
    expect(container.firstElementChild?.className).toContain('text-attention');
  });
});
