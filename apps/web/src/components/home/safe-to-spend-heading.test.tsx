// @vitest-environment happy-dom
/**
 * Home's Safe to spend heading follows the owner's look rule for headings: sentence case, normal
 * tracking, a real weight and the ink colour, never small grey.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SAFE_TO_SPEND_HEADING_ID, SafeToSpendHeading } from './safe-to-spend-heading';

describe('<SafeToSpendHeading>', () => {
  afterEach(() => {
    cleanup();
  });

  it('is the page heading, in sentence case, labelling the hero by its id', () => {
    render(<SafeToSpendHeading />);
    const heading = screen.getByRole('heading', { level: 1, name: 'Safe to spend today' });
    expect(heading.id).toBe(SAFE_TO_SPEND_HEADING_ID);
  });

  it('is ink at its body size and medium weight, never the muted grey', () => {
    render(<SafeToSpendHeading />);
    const classes = [...screen.getByRole('heading', { level: 1 }).classList];
    expect(classes).toStrictEqual(['text-base', 'font-medium', 'text-foreground']);
  });
});
