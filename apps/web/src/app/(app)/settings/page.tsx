import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { SettingsContent } from '@/components/settings/settings-content';

export const metadata: Metadata = { title: 'Settings' };

const FALLBACK = <SectionSkeleton label="Loading settings" rows={4} />;

const JUMPS = [
  { id: 'profile', label: 'Profile' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'devices', label: 'Devices' },
  { id: 'agents', label: 'Agents' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'passkeys', label: 'Passkeys' },
  { id: 'activity', label: 'Activity log' },
  { id: 'start-over', label: 'Start over' },
  { id: 'sign-out', label: 'Sign out' },
] as const;

export default function SettingsPage() {
  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-12">
      <header className="flex flex-col gap-2 lg:col-span-2">
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="max-w-prose text-muted-foreground">
          Who you are, the accounts nett follows, which phones forward SMS, which agents can read your ledger,
          and everything that touched it.
        </p>
      </header>
      <nav aria-label="Settings sections" className="hidden lg:block">
        <ul className="sticky top-6 flex flex-col">
          {JUMPS.map((jump) => (
            <li key={jump.id}>
              <Link
                href={`#${jump.id}`}
                className="flex min-h-11 items-center rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {jump.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="max-w-2xl min-w-0">
        <Suspense fallback={FALLBACK}>
          <SettingsContent />
        </Suspense>
      </div>
    </div>
  );
}
