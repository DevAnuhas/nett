'use client';
import type { ReactNode } from 'react';
import { DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { PopoverContent } from '@/components/ui/popover';
import { useChoicePopup } from './choice-popup-context';

/** What a ChoicePopup shows: the list or calendar, under a title on phones. */
export function ChoicePopupContent({ children }: { children: ReactNode }) {
  const { desktop, title, fitTrigger } = useChoicePopup();
  if (desktop) {
    return (
      <PopoverContent
        align="start"
        aria-label={title}
        className={fitTrigger ? 'w-(--radix-popover-trigger-width) min-w-72 gap-2 p-2' : 'w-auto gap-2 p-3'}
      >
        {children}
      </PopoverContent>
    );
  }
  return (
    <DrawerContent className="max-h-[88dvh] bg-card">
      <DrawerHeader className="px-5 pt-3 pb-2 text-left">
        <DrawerTitle className="text-xl font-semibold tracking-tight">{title}</DrawerTitle>
      </DrawerHeader>
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
        {children}
      </div>
    </DrawerContent>
  );
}
