'use client';
import { useCallback } from 'react';
import type { ReactNode } from 'react';
import { XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { DESKTOP_SHEET_QUERY, useMediaQuery } from '@/lib/use-media-query';
import { useSheetFocus } from '@/lib/use-sheet-focus';
import type { ReturnFocus } from '@/lib/use-sheet-focus';
import { cn } from '@/lib/utils';
import { MoneyProse } from './money-prose';

interface ResponsiveSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** A short commit can keep the sheet open until its result is available. */
  dismissible?: boolean;
  /** Keep the title for screen readers but do not show it. */
  hideTitle?: boolean;
  children: ReactNode;
  className?: string;
  /** Where focus goes when the control that opened the sheet has left the page (useSheetFocus). */
  returnFocus?: ReturnFocus;
}

/**
 * Nett's one sheet. Phones get the vaul bottom drawer (drag to dismiss, momentum, safe area);
 * from 768 px it is a Radix side panel. Both trap focus, close on Esc and restore focus.
 */
export function ResponsiveSheet({
  open,
  onOpenChange,
  title,
  description,
  dismissible = true,
  hideTitle = false,
  children,
  className,
  returnFocus,
}: ResponsiveSheetProps) {
  const desktop = useMediaQuery(DESKTOP_SHEET_QUERY);
  // Sheets here open from state, not a Radix trigger: return focus to the control that opened them.
  const { handleOpenAutoFocus, handleCloseAutoFocus } = useSheetFocus(returnFocus);
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next || dismissible) onOpenChange(next);
    },
    [dismissible, onOpenChange],
  );
  const titleClass = cn('text-xl font-semibold tracking-tight', hideTitle && 'sr-only');
  const body = cn(
    'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(20px,env(safe-area-inset-bottom))] md:px-6 md:pb-6',
    className,
  );

  if (desktop) {
    return (
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetContent
          showCloseButton={dismissible}
          onOpenAutoFocus={handleOpenAutoFocus}
          onCloseAutoFocus={handleCloseAutoFocus}
          side="right"
          className="w-[min(480px,100vw-48px)] gap-0 rounded-l-3xl border-l-0 bg-card sm:max-w-none"
        >
          <SheetHeader className="gap-1 px-6 pt-6 pb-4 pr-14 text-left">
            <SheetTitle className={titleClass}>{title}</SheetTitle>
            {description === undefined ? null : (
              <SheetDescription className="text-base">
                <MoneyProse text={description} />
              </SheetDescription>
            )}
          </SheetHeader>
          <div className={body}>{children}</div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    // vaul leaves focus on the trigger unless told otherwise: the trigger is then behind the modal
    // (aria-hidden), Tab walks the page behind the sheet and a screen reader stays outside it.
    // autoFocus moves focus into the sheet (its first control) and engages the focus trap; Escape
    // closes it and returns focus to the trigger.
    // oxlint-disable-next-line jsx-a11y/no-autofocus -- vaul's prop: focus the modal sheet on open (dialog pattern)
    <Drawer open={open} onOpenChange={onOpenChange} dismissible={dismissible} autoFocus>
      <DrawerContent
        className="bg-card"
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
      >
        {/* Drag, scrim and Esc still close it; VoiceOver users cannot drag, so a visible, labelled
            44 px button too, the same control as the desktop sheet. */}
        {dismissible ? (
          <DrawerClose asChild>
            <Button variant="ghost" size="icon" className="absolute top-2 right-2 z-10">
              <XIcon aria-hidden="true" />
              <span className="sr-only">Close</span>
            </Button>
          </DrawerClose>
        ) : null}
        <DrawerHeader className="gap-1 px-5 pt-3 pr-14 pb-3 text-left">
          <DrawerTitle className={titleClass}>{title}</DrawerTitle>
          {description === undefined ? null : (
            <DrawerDescription className="text-base">
              <MoneyProse text={description} />
            </DrawerDescription>
          )}
        </DrawerHeader>
        <div className={body}>{children}</div>
      </DrawerContent>
    </Drawer>
  );
}
