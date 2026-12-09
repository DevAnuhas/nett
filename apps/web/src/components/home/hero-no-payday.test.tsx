// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HeroNoPayday } from './hero-no-payday';

const LINE =
  'No payday seen yet: once your pay lands, Nett shares it, less bills and savings, over the days to the next payday.';

describe('<HeroNoPayday> (Home before the first payday)', () => {
  afterEach(() => {
    cleanup();
  });

  it('says why there is no number, with no placeholder for one', () => {
    render(<HeroNoPayday line={LINE} offerAddAccount={false} />);
    expect(screen.getByText(LINE).tagName).toBe('P');
    expect(screen.queryByText('—')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add an account' })).toBeNull();
  });

  it('offers Add an account to someone who has none', () => {
    render(<HeroNoPayday line={LINE} offerAddAccount />);
    expect(screen.getByRole('link', { name: 'Add an account' }).getAttribute('href')).toBe(
      '/onboarding?step=accounts',
    );
  });
});
