'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';

interface TransactionSheetProps {
  title: string;
  description?: string;
  /** The timeline URL without ?t=, restored on close. */
  closeHref: string;
  children: ReactNode;
}

/** The ?t= sheet. Closing it returns to the same list, filters and scroll position. */
export function TransactionSheet({ title, description, closeHref, children }: TransactionSheetProps) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [, startTransition] = useTransition();
  const handleOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (!next) {
        startTransition(() => {
          router.replace(closeHref, { scroll: false });
        });
      }
    },
    [closeHref, router],
  );
  return (
    <ResponsiveSheet open={open} onOpenChange={handleOpenChange} title={title} description={description}>
      {children}
    </ResponsiveSheet>
  );
}
