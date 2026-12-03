'use client';
import { useCallback, useRef } from 'react';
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
import { cn } from '@/lib/utils';

interface ResponsiveSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Keep the title for screen readers but do not show it. */
  hideTitle?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * nett's one sheet. Phones get the vaul bottom drawer (drag to dismiss, momentum, safe area);
 * from 768 px it is a Radix side panel. Both trap focus, close on Esc and restore focus.
 */
export function ResponsiveSheet({
  open,
  onOpenChange,
  title,
  description,
  hideTitle = false,
  children,
  className,
}: ResponsiveSheetProps) {
  const desktop = useMediaQuery(DESKTOP_SHEET_QUERY);
  const returnTo = useRef<HTMLElement | null>(null);
  // Before focus moves into the sheet: the control that opened it. Sheets here open from state,
  // not from a Radix trigger, so Radix alone would leave focus on the page body when they close.
  const handleOpenAutoFocus = useCallback(() => {
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);
  const handleCloseAutoFocus = useCallback((event: Event) => {
    const target = returnTo.current;
    returnTo.current = null;
    if (target === null || !target.isConnected) return;
    event.preventDefault();
    target.focus();
  }, []);
  const titleClass = cn('text-xl font-semibold tracking-tight', hideTitle && 'sr-only');
  const body = cn(
    'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(20px,env(safe-area-inset-bottom))] md:px-6 md:pb-6',
    className,
  );

  if (desktop) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          onOpenAutoFocus={handleOpenAutoFocus}
          onCloseAutoFocus={handleCloseAutoFocus}
          side="right"
          className="w-[min(480px,100vw-48px)] gap-0 rounded-l-3xl border-l-0 bg-card sm:max-w-none"
        >
          <SheetHeader className="gap-1 px-6 pt-6 pb-4 pr-14 text-left">
            <SheetTitle className={titleClass}>{title}</SheetTitle>
            {description === undefined ? null : (
              <SheetDescription className="text-base">{description}</SheetDescription>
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
    <Drawer open={open} onOpenChange={onOpenChange} autoFocus>
      <DrawerContent
        className="bg-card"
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
      >
        {/* Drag, scrim and Esc still close it; VoiceOver users cannot drag, so a visible, labelled
            44 px button too (UX review S10), the same control as the desktop sheet. */}
        <DrawerClose asChild>
          <Button variant="ghost" size="icon" className="absolute top-2 right-2 z-10">
            <XIcon aria-hidden="true" />
            <span className="sr-only">Close</span>
          </Button>
        </DrawerClose>
        <DrawerHeader className="gap-1 px-5 pt-3 pr-14 pb-3 text-left">
          <DrawerTitle className={titleClass}>{title}</DrawerTitle>
          {description === undefined ? null : (
            <DrawerDescription className="text-base">{description}</DrawerDescription>
          )}
        </DrawerHeader>
        <div className={body}>{children}</div>
      </DrawerContent>
    </Drawer>
  );
}
