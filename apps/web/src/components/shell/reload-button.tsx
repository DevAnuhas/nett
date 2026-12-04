'use client';
import { RefreshCw } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { MouseEvent } from 'react';
import { Button } from '@/components/ui/button';

/** A click the browser turns into "open in a new tab or window": left to it. */
function opensElsewhere(event: MouseEvent): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/**
 * "Try again" on the offline page (D-063). The service worker serves this page at the address the
 * person asked for, so trying again means loading that address again.
 *
 * It is a link with an empty href: that resolves to the page's own URL, query string included, so it
 * works before or without JavaScript (a GET form would drop the query). Offline, the worker answers
 * the load with this page again; online, the network answers it.
 *
 * With JavaScript, a tap while the device is still offline does not reload into the same page: it
 * says so, afresh on every tap. Online, it reloads and shows it is working until the page goes.
 */
export function ReloadButton() {
  const [offlineTaps, setOfflineTaps] = useState(0);
  const [reloading, setReloading] = useState(false);
  const handleClick = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    if (opensElsewhere(event)) return;
    event.preventDefault();
    if (!navigator.onLine) {
      setOfflineTaps((taps) => taps + 1);
      return;
    }
    setReloading(true);
    globalThis.location.reload();
  }, []);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Button asChild aria-busy={reloading || undefined}>
        {/* oxlint-disable-next-line jsx-a11y/anchor-is-valid -- an empty href is this page's own URL, query included: the retry that works without JavaScript */}
        <a href="" onClick={handleClick}>
          <RefreshCw aria-hidden="true" className={reloading ? 'animate-spin' : undefined} />
          Try again
        </a>
      </Button>
      <output className="text-sm text-muted-foreground">
        {offlineTaps > 0 ? (
          <span key={offlineTaps} className="animate-in fade-in-0">
            Still offline.
          </span>
        ) : null}
      </output>
    </div>
  );
}
