import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { DownloadContent } from '@/components/download/download-content';
import { PageShell } from '@/components/layout/page-shell';
import { appStoreState } from '@/lib/app-store';

/** Once the app is listed, Safari on an iPhone shows the system's own banner for it. */
export function generateMetadata(): Metadata {
  const store = appStoreState();
  return {
    title: 'Get Nett',
    description: 'How to get Nett on your iPhone, and where it runs in a browser.',
    itunes: store.listed ? { appId: store.appId } : undefined,
  };
}

/** How to get Nett. Honest about the listing: "coming" until APP_STORE_URL is set (lib/site.ts). */
export default function DownloadPage(): ReactElement {
  const store = appStoreState();
  return (
    <PageShell
      title="Get Nett on your iPhone"
      lead={
        store.listed
          ? `Nett for iPhone is on the App Store in ${store.availability}.`
          : `Nett for iPhone is coming to the App Store in ${store.availability}.`
      }
    >
      <DownloadContent store={store} />
    </PageShell>
  );
}
