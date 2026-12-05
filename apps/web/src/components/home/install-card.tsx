'use client';
import { Share, X } from 'lucide-react';
import { useCallback, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { INSTALL_DISMISSED_KEY, shouldOfferIosInstall } from '@/lib/pwa/install';

const listeners = new Set<() => void>();

function readDismissed(): boolean {
  try {
    return localStorage.getItem(INSTALL_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function getSnapshot(): boolean {
  const nav: Navigator & { standalone?: boolean } = navigator;
  return shouldOfferIosInstall({
    userAgent: nav.userAgent,
    maxTouchPoints: nav.maxTouchPoints,
    standalone: nav.standalone === true,
    displayModeStandalone: globalThis.matchMedia('(display-mode: standalone)').matches,
    dismissed: readDismissed(),
  });
}

function getServerSnapshot(): boolean {
  return false;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A quiet card, not a modal: how to add Nett to the Home Screen on iPhone (needed for alerts). */
export function InstallCard() {
  const show = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const handleDismiss = useCallback(() => {
    try {
      localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
    } catch {
      // Storage blocked: the card simply returns next visit.
    }
    for (const listener of listeners) listener();
  }, []);
  if (!show) return null;
  return (
    <aside
      aria-labelledby="install-title"
      className="flex gap-3 rounded-lg border border-dashed border-border-strong p-4"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 id="install-title" className="font-semibold">
          Add Nett to your Home Screen
        </h2>
        <p className="text-sm text-muted-foreground">
          Tap <Share aria-label="Share" className="inline size-4 align-[-3px]" /> in Safari, then Add to Home
          Screen. Alerts for new questions only reach the Home Screen app.
        </p>
      </div>
      <Button variant="ghost" size="icon-sm" onClick={handleDismiss} aria-label="Dismiss">
        <X aria-hidden="true" />
      </Button>
    </aside>
  );
}
