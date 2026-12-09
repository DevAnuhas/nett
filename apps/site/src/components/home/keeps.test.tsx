// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import PrivacyPage from '@/app/privacy/page';
import { KEEPS } from './keeps';

/** What the privacy page must say for each of Home's five lines to be true, in the page's own words. */
const BEHIND = [
  'One-time passwords are dropped before anything is stored',
  'texts from anyone else are never stored',
  'Nett does not sell your data or share it for advertising',
  'Mumbai, India',
  'Delete account removes your account for good',
];

describe('what Nett keeps, on Home', () => {
  afterEach(() => {
    cleanup();
  });

  it('is five lines', () => {
    expect(KEEPS).toHaveLength(BEHIND.length);
  });

  it('says nothing the privacy page does not state', () => {
    render(<PrivacyPage />);
    expect(BEHIND.filter((fact) => !document.body.textContent.includes(fact))).toStrictEqual([]);
  });
});
