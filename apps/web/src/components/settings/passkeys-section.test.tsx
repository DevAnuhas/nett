// @vitest-environment happy-dom
/**
 * Settings › Passkeys shows what the server read with the page (loadPasskeys) on its first render,
 * and reads nothing more on its own. A skeleton that the list, or its absence, replaced after a
 * network call moved every section below it: on a phone, Start over moved 76 px between a press and
 * its release, and the press was lost (J16).
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PasskeyItem, PasskeysRead } from '@/lib/auth/passkey-items';
import { deferred } from '@/lib/testing/deferred';
import { uiError } from '@/lib/ui-error';
import { PasskeysSection } from './passkeys-section';

const PASSKEY: PasskeyItem = {
  id: '0b3f1c2e-0020-4000-8000-0000000000a2',
  name: 'Test phone',
  createdAt: '2026-11-02T09:00:00+05:30',
  lastUsedAt: null,
};

const ONE: PasskeysRead = { ok: true, data: [PASSKEY] };
const NONE: PasskeysRead = { ok: true, data: [] };
const UNREAD: PasskeysRead = { ok: false, error: uiError('unexpected') };

/** Any request the section makes: none may leave on its first render, and none ever answers. */
function stubNetwork() {
  // Never answers.
  const fetch = vi.fn<() => Promise<Response>>(async () => deferred<Response>().promise);
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_synthetic_test_only');
  return fetch;
}

function skeletons(): number {
  return document.querySelectorAll('[data-slot="skeleton"]').length;
}

describe('<PasskeysSection>', () => {
  afterEach(() => {
    cleanup();
    // What a hydration test put in the page, even when it failed before taking it out.
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('shows the list the server read on its first render, with no skeleton, and reads nothing itself', () => {
    const fetch = stubNetwork();
    render(<PasskeysSection fixture={false} today="2026-12-10" demo={false} initial={ONE} />);
    expect([screen.getAllByRole('listitem').length, skeletons(), fetch.mock.calls.length]).toStrictEqual([
      1, 0, 0,
    ]);
    expect(screen.queryByText('Test phone')).not.toBeNull();
  });

  it('with no passkeys, shows no list and no skeleton: Add a passkey is where it stays', () => {
    const fetch = stubNetwork();
    render(<PasskeysSection fixture={false} today="2026-12-10" demo={false} initial={NONE} />);
    expect([screen.queryAllByRole('listitem').length, skeletons(), fetch.mock.calls.length]).toStrictEqual([
      0, 0, 0,
    ]);
    expect(screen.queryByRole('button', { name: 'Add a passkey' })).not.toBeNull();
  });

  it('says at once when the server could not read the list', () => {
    const fetch = stubNetwork();
    render(<PasskeysSection fixture={false} today="2026-12-10" demo={false} initial={UNREAD} />);
    expect([screen.getByRole('alert').textContent, skeletons(), fetch.mock.calls.length]).toStrictEqual([
      'Passkeys could not be loaded.',
      0,
      0,
    ]);
  });

  it('announces a failed read: its alert is empty in the server HTML and filled once the page is live', async () => {
    stubNetwork();
    const page = <PasskeysSection fixture={false} today="2026-12-10" demo={false} initial={UNREAD} />;
    const container = document.createElement('div');
    container.innerHTML = renderToString(page);
    document.body.append(container);
    // A screen reader announces an alert when text arrives in it, not one already there at load. It
    // holds one line's height from the server's HTML on, so its text arriving moves nothing below it.
    const alert = within(container).getByRole('alert');
    const before = [alert.textContent, alert.classList.contains('min-h-4.5')];
    const root = await act(async () => hydrateRoot(container, page));
    try {
      expect([before, within(container).getByRole('alert').textContent]).toStrictEqual([
        ['', true],
        'Passkeys could not be loaded.',
      ]);
    } finally {
      act(() => {
        root.unmount();
      });
    }
  });
});
