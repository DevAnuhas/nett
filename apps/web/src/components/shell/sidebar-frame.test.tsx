// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SidebarFrame } from './sidebar-frame';

function classesOf(element: Element | null): string[] {
  return element === null ? [] : element.className.split(' ');
}

describe('<SidebarFrame>', () => {
  afterEach(() => {
    cleanup();
  });

  it('scrolls on its own, so the Account menu at its foot is reachable in a short window', () => {
    // happy-dom does not lay out: this pins the contract the layout needs. Fixed to the window's
    // height (inset-y-0), the frame must scroll, or what is below the fold can never be reached.
    const { container } = render(
      <SidebarFrame>
        <nav aria-label="Main">Home</nav>
        <button type="button">Account</button>
      </SidebarFrame>,
    );
    const frame = container.querySelector('aside');
    expect(classesOf(frame)).toStrictEqual(expect.arrayContaining(['fixed', 'inset-y-0', 'overflow-y-auto']));
    expect(screen.getByRole('button', { name: 'Account' }).closest('aside')).toBe(frame);
  });
});
