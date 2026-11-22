'use client';
import { KeyRound } from 'lucide-react';
import { SectionHeader } from '@/components/nett/section-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { usePasskeys } from '@/lib/auth/use-passkeys';
import { formatShortDate } from '@/lib/format/dates';
import { PasskeyRemove } from './passkey-remove';

/** Sign in with Face ID, Touch ID or a security key instead of an email link. */
export function PasskeysSection({ fixture, today }: { fixture: boolean; today: string }) {
  const { items, error, pending, add, remove } = usePasskeys(fixture);
  return (
    <section id="passkeys" aria-labelledby="passkeys-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="passkeys-title" title="Passkeys" />
      <p className="-mt-2 text-sm text-muted-foreground">
        Sign in with Face ID, Touch ID or a security key. No email needed.
      </p>
      {items === null ? <Skeleton className="h-16 rounded-lg" /> : null}
      {items !== null && items.length > 0 ? (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {items.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 p-4">
              <span className="flex flex-col">
                <span className="font-medium">{p.name}</span>
                <span className="text-sm text-subtle">
                  Added {formatShortDate(p.createdAt.slice(0, 10), today)}
                  {p.lastUsedAt === null
                    ? ''
                    : `, last used ${formatShortDate(p.lastUsedAt.slice(0, 10), today)}`}
                </span>
              </span>
              <PasskeyRemove id={p.id} name={p.name} onRemove={remove} />
            </li>
          ))}
        </ul>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="text-sm font-medium text-attention">
          {error}
        </p>
      )}
      <Button variant="outline" onClick={add} disabled={pending} className="self-start">
        <KeyRound aria-hidden="true" />
        Add a passkey
      </Button>
    </section>
  );
}
