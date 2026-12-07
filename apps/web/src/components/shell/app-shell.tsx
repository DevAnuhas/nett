import { Suspense } from 'react';
import type { ReactNode } from 'react';
import { FastAddProvider } from '@/components/fast-add/fast-add-provider';
import { AnsweredProvider } from '@/components/questions/answered-provider';
import { OfflineBanner } from '@/components/nett/offline-banner';
import { AiConsentSlot } from './ai-consent-slot';
import { MobileHeader } from './mobile-header';
import { PasskeyOfferSlot } from './passkey-offer-slot';
import { Sidebar } from './sidebar';
import { TabBar } from './tab-bar';

/** Signed-in frame: sidebar or tab bar, an offline notice when needed, and the page. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <AnsweredProvider>
      <FastAddProvider>
        <div className="min-h-dvh lg:pl-[var(--nett-sidebar-width)]">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-2.5 focus:shadow-lg"
          >
            Skip to content
          </a>
          <Sidebar />
          <MobileHeader />
          <div className="sticky top-0 z-30 lg:top-4 lg:px-[var(--nett-gutter)]">
            <OfflineBanner />
          </div>
          <main
            id="main"
            className="mx-auto w-full max-w-[var(--nett-content-max)] px-[var(--nett-gutter)] pt-2 pb-[calc(var(--nett-tabbar-height)+env(safe-area-inset-bottom)+32px)] lg:pt-8 lg:pb-10"
          >
            <Suspense fallback={null}>
              <PasskeyOfferSlot />
            </Suspense>
            <Suspense fallback={null}>
              <AiConsentSlot />
            </Suspense>
            {children}
          </main>
          <TabBar />
        </div>
      </FastAddProvider>
    </AnsweredProvider>
  );
}
