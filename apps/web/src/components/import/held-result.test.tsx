// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { importHeldRow } from '@/dev/fixtures/imports';
import { HeldResult } from './held-result';

describe('<HeldResult>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps the amount in its heading whole, the words exactly the title', () => {
    render(<HeldResult result={importHeldRow} today="2026-12-04" />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toContain('Rs 1,250.00');
    const whole = [...heading.querySelectorAll('span.whitespace-nowrap')].map((el) => el.textContent);
    expect(whole).toStrictEqual(['Rs 1,250.00']);
  });
});
