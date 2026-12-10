'use client';
import { KeyRound } from 'lucide-react';
import { SectionHeader } from '@/components/nett/section-header';
import { Button } from '@/components/ui/button';
import type { PasskeysRead } from '@/lib/auth/passkey-items';
import { usePasskeys } from '@/lib/auth/use-passkeys';
import { formatShortDate } from '@/lib/format/dates';
import { sectionActions } from '@/lib/settings/demo';
import { DemoNote } from './demo-note';
import { PasskeyRemove } from './passkey-remove';
import { PasskeyRename } from './passkey-rename';

/** Sign in with Face ID, Touch ID or a security key instead of an email link. */
interface PasskeysSectionProps {
  fixture: boolean;
  /** The list as the server read it with the page: final, so nothing below the section moves. */
  initial: PasskeysRead;
  today: string;
  /** The shared demo: no new passkeys (they would sign strangers into it). */
  demo: boolean;
}

export function PasskeysSection({ fixture, initial, today, demo }: PasskeysSectionProps) {
  const { items, error, pending, ready, add, rename, remove } = usePasskeys(fixture, initial);
  // A list that could not be read gives nothing to judge "empty" by.
  const actions = sectionActions(demo, items?.length ?? 1);
  return (
    <section id="passkeys" aria-labelledby="passkeys-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="passkeys-title" title="Passkeys" focusable />
      <p className="-mt-2 text-sm text-muted-foreground">
        Sign in with Face ID, Touch ID or a security key. No email needed.
      </p>
      {items !== null && items.length > 0 ? (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {items.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 p-4">
              <span className="flex min-w-0 flex-col">
                <span className="font-medium break-words">{p.name}</span>
                <span className="text-sm text-subtle">
                  Added {formatShortDate(p.createdAt.slice(0, 10), today)}
                  {p.lastUsedAt === null
                    ? ''
                    : `, last used ${formatShortDate(p.lastUsedAt.slice(0, 10), today)}`}
                </span>
              </span>
              <span className="flex shrink-0 flex-wrap justify-end gap-2">
                <PasskeyRename id={p.id} name={p.name} onRename={rename} />
                <PasskeyRemove id={p.id} name={p.name} onRemove={remove} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {error === null ? null : (
        // Its text arrives once the page is live (ready), on the render that also enables its
        // buttons: a screen reader announces an alert when text arrives in it, not one already there
        // in the server's HTML (a list the server could not read). It holds one line's height from
        // the server's HTML on, so the text arriving moves nothing below it.
        <p role="alert" className="min-h-4.5 text-sm font-medium text-attention">
          {ready ? error : null}
        </p>
      )}
      {actions.canAdd ? (
        <Button
          variant="outline"
          onClick={add}
          disabled={pending || !ready}
          aria-busy={pending || !ready}
          className="self-start"
        >
          <KeyRound aria-hidden="true" />
          Add a passkey
        </Button>
      ) : null}
      <DemoNote note={actions.note} />
    </section>
  );
}
