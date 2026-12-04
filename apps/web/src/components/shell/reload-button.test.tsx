// @vitest-environment happy-dom
/**
 * "Try again" on the offline page (D-063): a real link to the page's own address, so it works before
 * or without JavaScript; with JavaScript, a tap while still offline says so instead of reloading into
 * the same page, and a tap once online reloads the address the person asked for.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReloadButton } from './reload-button';

function noop(): void {
  // location.reload stand-in: the test only counts calls.
}

function setUp(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
  const reload = vi.spyOn(location, 'reload').mockImplementation(noop);
  render(<ReloadButton />);
  return { reload, link: tryAgainLink() };
}

/**
 * The "Try again" link. Found by its text, not its role: testing-library's role query skips an
 * `<a href="">`, but browsers expose any `<a href>` as a link (HTML-AAM), and journey S05 checks the
 * role in WebKit and Chromium.
 */
function tryAgainLink(): HTMLAnchorElement {
  const link = screen.getByText('Try again').closest('a');
  if (link === null || !link.hasAttribute('href')) throw new Error('"Try again" is not a link');
  return link;
}

describe('the Try again link', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("is a link to the page's own address: an empty href keeps the query, and needs no JavaScript", () => {
    const { link } = setUp(false);
    expect(link.getAttribute('href')).toBe('');
    expect(new URL(link.getAttribute('href')!, 'https://nett.test/timeline?month=2026-11').href).toBe(
      'https://nett.test/timeline?month=2026-11',
    );
  });

  it('says nothing until tapped', () => {
    setUp(false);
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('stays on the page while still offline and says so, on every tap', () => {
    const { reload, link } = setUp(false);
    const navigated = [fireEvent.click(link), fireEvent.click(link)];
    expect({
      navigated,
      reloads: reload.mock.calls.length,
      status: screen.getByRole('status').textContent,
      busy: link.getAttribute('aria-busy'),
    }).toStrictEqual({ navigated: [false, false], reloads: 0, status: 'Still offline.', busy: null });
  });

  it('shows the message afresh on each tap, so a repeat tap is not a dead click', () => {
    const { link } = setUp(false);
    fireEvent.click(link);
    const first = screen.getByText('Still offline.');
    fireEvent.click(link);
    expect(screen.getByText('Still offline.')).not.toBe(first);
  });

  it('reloads the same address once online, and shows it is working until the page goes', () => {
    const { reload, link } = setUp(true);
    const navigated = fireEvent.click(link);
    expect({
      navigated,
      reloads: reload.mock.calls.length,
      busy: link.getAttribute('aria-busy'),
    }).toStrictEqual({
      navigated: false,
      reloads: 1,
      busy: 'true',
    });
  });

  it('leaves a click that opens a new tab or window to the browser', () => {
    const { reload, link } = setUp(true);
    const opened = [
      fireEvent.click(link, { metaKey: true }),
      fireEvent.click(link, { ctrlKey: true }),
      fireEvent.click(link, { shiftKey: true }),
      fireEvent.click(link, { button: 1 }),
    ];
    expect({ opened, reloads: reload.mock.calls.length }).toStrictEqual({
      opened: [true, true, true, true],
      reloads: 0,
    });
  });
});
