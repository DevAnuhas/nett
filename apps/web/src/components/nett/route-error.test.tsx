// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RouteError } from './route-error';

/** Counts retries, for one test. */
function retries() {
  const calls = { count: 0 };
  const retry = (): void => {
    calls.count += 1;
  };
  return { calls, retry };
}

/** An error as Next forwards it from a Server Component: generic, with a digest. */
function serverError(digest: string): Error {
  return Object.assign(new Error('hidden'), { digest });
}

describe('<RouteError> (error.tsx)', () => {
  afterEach(() => {
    cleanup();
  });

  it('says calmly what happened and that the ledger is untouched', () => {
    const { retry } = retries();
    render(<RouteError error={new Error('boom')} retry={retry} />);
    expect(screen.getByRole('heading', { name: 'This screen didn’t load' })).toBeDefined();
    expect(screen.getByText(/Your ledger is untouched/u)).toBeDefined();
    expect(screen.queryByText(/boom/u)).toBeNull();
  });

  it('tries again through the boundary’s retry', () => {
    const { calls, retry } = retries();
    render(<RouteError error={new Error('boom')} retry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(calls.count).toBe(1);
  });

  it('shows the server’s reference when there is one, to match the logs', () => {
    const { retry } = retries();
    render(<RouteError error={serverError('2871634950')} retry={retry} />);
    expect(screen.getByText('Reference 2871634950')).toBeDefined();
  });

  it('copes with a thrown value that is not an Error', () => {
    const { retry } = retries();
    render(<RouteError error="plain string" retry={retry} />);
    expect(screen.queryByText(/Reference/u)).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to Home' }).getAttribute('href')).toBe('/');
  });
});
