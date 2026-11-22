// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HydrationMarker } from './hydration-marker';

describe('<HydrationMarker>', () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.hydrated;
  });

  it('marks <html data-hydrated="true"> once React has hydrated (the e2e harness waits for it)', () => {
    expect(document.documentElement.dataset.hydrated).toBeUndefined();
    render(<HydrationMarker />);
    expect(document.documentElement.dataset.hydrated).toBe('true');
  });

  it('renders nothing visible', () => {
    const { container } = render(<HydrationMarker />);
    expect(container.innerHTML).toBe('');
  });
});
