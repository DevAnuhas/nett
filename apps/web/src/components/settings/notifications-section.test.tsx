// @vitest-environment happy-dom
/**
 * Settings › Notifications shows its final hint on its first client render wherever that needs no
 * answer from the service worker: on an iPhone outside the installed app (and any other state but on
 * and off), and wherever this device remembers its last on or off. A hint that changed after a slow
 * check made the section taller under everything below it: on a phone, Start over moved between a
 * press and its release, and the press was lost (J16).
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PUSH_STATE_KEY } from '@/lib/push/use-push';
import { deferred } from '@/lib/testing/deferred';
import { OtherAction } from '@/lib/testing/other-action';
import { useHydrated } from '@/lib/use-hydrated';
import { NotificationsSection } from './notifications-section';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const CHECKING = 'Checking this device.';
const INSTALL =
  'On iPhone, alerts only reach the installed app: tap Share, then Add to Home Screen, and open Nett from there.';
const UNSUPPORTED =
  'This browser cannot receive alerts. The evening digest and the Questions list still work.';
const ON = 'This device gets an alert at once for large amounts and anything that does not add up.';
const OFF =
  'Large amounts and anything that does not add up reach you at once. Everything else waits for the evening digest.';

/** A service worker registration whose push subscription is there or not. */
function registered(subscribed: boolean) {
  return { pushManager: { getSubscription: async () => (subscribed ? {} : null) } };
}

/** This device: its browser, whether alerts are allowed, and what the service worker answers. */
function device(options: {
  userAgent: string;
  maxTouchPoints?: number;
  permission?: 'default' | 'granted' | 'denied';
  registration: Promise<unknown>;
}): void {
  vi.stubGlobal('navigator', {
    userAgent: options.userAgent,
    maxTouchPoints: options.maxTouchPoints ?? 0,
    serviceWorker: { getRegistration: async () => options.registration },
  });
  // Only its presence is read.
  vi.stubGlobal('PushManager', {});
  vi.stubGlobal('Notification', { permission: options.permission ?? 'default' });
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'BSyntheticTestKeyOnly');
}

/** A service worker that never answers. */
async function never(): Promise<unknown> {
  return deferred<unknown>().promise;
}

function hint(): string {
  const control = screen.getByRole('switch', { name: 'Alerts on this device' });
  return (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.querySelector(`[id="${id}"]`)?.textContent ?? '')
    .join(' ')
    .trim();
}

/** Storage in a private window that refuses it. */
function refuse(): never {
  throw new DOMException('The operation is insecure.', 'SecurityError');
}

/** Settings in short: the section, then a control that waits for hydration (as Start over does). */
function HydrationPage() {
  const hydrated = useHydrated();
  return (
    <>
      <NotificationsSection />
      <button type="button" disabled={!hydrated}>
        Start over
      </button>
    </>
  );
}

/** "enabled <hint>" or "disabled <hint>": the control (by its name: the switch is a button too) and the hint. */
function painted(container: HTMLElement): string {
  const control = within(container).getByRole('button', { name: 'Start over' });
  return `${control.hasAttribute('disabled') ? 'disabled' : 'enabled'} ${hint()}`;
}

describe('<NotificationsSection>', () => {
  afterEach(() => {
    cleanup();
    // What a hydration test put in the page, even when it failed before taking it out.
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    localStorage.clear();
  });

  it('on an iPhone outside the installed app, shows the install hint on its first render, though the service worker never answers', () => {
    device({ userAgent: IPHONE, maxTouchPoints: 5, registration: never() });
    render(<NotificationsSection />);
    expect(hint()).toBe(INSTALL);
  });

  it("shows this device's remembered on at once, though the service worker never answers", () => {
    device({ userAgent: DESKTOP, permission: 'granted', registration: never() });
    localStorage.setItem(PUSH_STATE_KEY, 'on');
    render(<NotificationsSection />);
    const control = screen.getByRole('switch', { name: 'Alerts on this device' });
    expect([hint(), control.getAttribute('aria-checked')]).toStrictEqual([ON, 'true']);
  });

  it('corrects a remembered state when the check says otherwise, and remembers the answer', async () => {
    device({ userAgent: DESKTOP, permission: 'granted', registration: Promise.resolve(registered(false)) });
    localStorage.setItem(PUSH_STATE_KEY, 'on');
    await act(async () => {
      render(<NotificationsSection />);
    });
    expect([hint(), localStorage.getItem(PUSH_STATE_KEY)]).toStrictEqual([OFF, 'off']);
  });

  it('with nothing remembered, checks, shows the answer and remembers it', async () => {
    device({ userAgent: DESKTOP, permission: 'granted', registration: Promise.resolve(registered(true)) });
    render(<NotificationsSection />);
    // The one change left: a first visit on this device, before anything was remembered.
    expect(hint()).toBe(CHECKING);
    await act(async () => {
      await Promise.resolve();
    });
    expect([hint(), localStorage.getItem(PUSH_STATE_KEY)]).toStrictEqual([ON, 'on']);
  });

  it('works without storage (a private window that refuses it)', async () => {
    device({ userAgent: DESKTOP, permission: 'granted', registration: Promise.resolve(registered(true)) });
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse, clear: refuse });
    await act(async () => {
      render(<NotificationsSection />);
    });
    expect(hint()).toBe(ON);
  });

  it('on an iPhone, the hint is final by the time a control waiting for hydration is enabled', async () => {
    device({ userAgent: IPHONE, maxTouchPoints: 5, registration: never() });
    const container = document.createElement('div');
    container.innerHTML = renderToString(<HydrationPage />);
    document.body.append(container);
    // Every state the page could paint: one record per commit (a microtask after its mutations).
    const states = [painted(container)];
    const observer = new MutationObserver(() => {
      states.push(painted(container));
    });
    observer.observe(container, { subtree: true, childList: true, attributes: true, characterData: true });
    const root = await act(async () => hydrateRoot(container, <HydrationPage />));
    try {
      // The state after the last commit, whether or not its record was delivered before disconnect.
      states.push(painted(container));
      observer.disconnect();
      // Enabled only ever with the final hint, and enabled at the end.
      const enabled = states.filter((state) => state.startsWith('enabled'));
      expect(new Set(enabled)).toStrictEqual(new Set([`enabled ${INSTALL}`]));
      expect(states.at(-1)).toBe(`enabled ${INSTALL}`);
    } finally {
      act(() => {
        root.unmount();
      });
    }
  });

  it("never holds the page's other actions while it checks the device", async () => {
    device({ userAgent: DESKTOP, permission: 'granted', registration: never() });
    render(
      <>
        <NotificationsSection />
        <OtherAction />
      </>,
    );
    await act(async () => {
      screen.getByRole('button', { name: 'Run' }).click();
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Done' })).not.toBeNull();
  });

  it('keeps the switch from use until the check has confirmed a remembered state', async () => {
    device({ userAgent: DESKTOP, permission: 'granted', registration: Promise.resolve(registered(true)) });
    localStorage.setItem(PUSH_STATE_KEY, 'on');
    render(<NotificationsSection />);
    const control = screen.getByRole('switch', { name: 'Alerts on this device' });
    const before = control.hasAttribute('disabled');
    await act(async () => {
      await Promise.resolve();
    });
    expect([before, control.hasAttribute('disabled'), hint()]).toStrictEqual([true, false, ON]);
  });

  it('reads as a browser without alerts when the check itself fails', async () => {
    device({
      userAgent: DESKTOP,
      permission: 'granted',
      registration: Promise.reject(new DOMException('Denied', 'SecurityError')),
    });
    await act(async () => {
      render(<NotificationsSection />);
    });
    expect(hint()).toBe(UNSUPPORTED);
  });
});
