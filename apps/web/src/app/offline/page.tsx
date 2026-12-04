import type { Metadata } from 'next';
import { Wordmark } from '@/components/nett/wordmark';
import { ReloadButton } from '@/components/shell/reload-button';

export const metadata: Metadata = { title: 'Offline' };

/** Served by the service worker for a page load while the device is offline (D-062). Static: needs no session and no data. */
export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-6 py-12">
      <Wordmark />
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">You are offline</h1>
        <p className="text-muted-foreground">
          Nett shows balances fresh from your ledger, never from a copy kept on this device, so it needs a
          connection. Nothing is lost: reconnect and carry on where you left off.
        </p>
      </div>
      <ReloadButton />
    </main>
  );
}
