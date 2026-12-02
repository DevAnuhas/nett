// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useHydrated } from './use-hydrated';

function SaveButton() {
  const hydrated = useHydrated();
  return (
    <button type="button" disabled={!hydrated} aria-busy={!hydrated}>
      Save
    </button>
  );
}

describe('useHydrated', () => {
  afterEach(() => {
    cleanup();
  });

  it('is false in the server render, so the control arrives disabled and busy', () => {
    const html = renderToString(<SaveButton />);
    expect(html).toContain('disabled');
    expect(html).toContain('aria-busy="true"');
  });

  it('is true once React runs in the browser, so the control works', () => {
    render(<SaveButton />);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveProperty('disabled', false);
    expect(button.getAttribute('aria-busy')).toBe('false');
  });
});
