'use client';
import { useCallback, useTransition } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { DESKTOP_SHEET_QUERY, useMediaQuery } from '@/lib/use-media-query';
import { useSheetFocus } from '@/lib/use-sheet-focus';
import type { ReturnFocus } from '@/lib/use-sheet-focus';
import { MoneyProse } from '../money-prose';
import { ConfirmActions } from './confirm-actions';

/**
 * What runs on confirm, given what the person typed in the phrase field ('' when the sheet asks for
 * no phrase): an action that sends it on lets the server check it again, by the same rule. The sheet
 * stays open and busy until it settles, then closes. Focus then goes back to the control that opened
 * the sheet, unless the action settles with an element: that element takes focus once the sheet has
 * closed. Settle with one when the result shows elsewhere and the opener may be leaving the page
 * (Undo rule's result row); settle with null to keep the opener.
 */
export type ConfirmAction =
  | ((typed: string) => Promise<void>)
  | ((typed: string) => Promise<HTMLElement | null>);

export interface ConfirmSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The question: "Revoke iPhone 15?" */
  title: string;
  /** What will happen, in plain words, including whether it can be undone. */
  consequence: string;
  /** The outcome as the confirm button's label: "Revoke iPhone 15", never "Confirm". */
  confirmLabel: string;
  cancelLabel?: string;
  /** 'destructive' for what cannot be undone: the confirm button takes the destructive style. */
  tone?: 'default' | 'destructive';
  /** For the gravest actions: the confirm button works only once this phrase is typed. */
  typedPhrase?: string;
  /** Runs the action; see ConfirmAction for where focus goes after it. */
  onConfirm: ConfirmAction;
  /**
   * Where focus goes when the control that opened the sheet has left the page by the time it closes
   * (the action's answer replaced its card): resolved at the close (useSheetFocus).
   */
  returnFocus?: ReturnFocus;
}

const TITLE = 'text-xl font-semibold tracking-tight';

/**
 * Nett's one confirmation (UI run 6): a bottom sheet on phones, a centred dialog from 768 px, both
 * [alertdialog] named by the question and described by the consequence. While the action runs it
 * cannot be dismissed, so nobody walks away thinking they cancelled something that went through.
 */
export function ConfirmSheet({
  open,
  onOpenChange,
  title,
  consequence,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  typedPhrase,
  onConfirm,
  returnFocus,
}: ConfirmSheetProps) {
  const desktop = useMediaQuery(DESKTOP_SHEET_QUERY);
  const { handleOpenAutoFocus, handleCloseAutoFocus, focusOnClose } = useSheetFocus(returnFocus);
  const [pending, startTransition] = useTransition();
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next && pending) return;
      onOpenChange(next);
    },
    [onOpenChange, pending],
  );
  const handleCancel = useCallback(() => {
    handleOpenChange(false);
  }, [handleOpenChange]);
  const handleConfirm = useCallback(
    (typed: string) => {
      startTransition(async () => {
        const focusNext = await onConfirm(typed);
        if (focusNext instanceof HTMLElement) focusOnClose(focusNext);
        onOpenChange(false);
      });
    },
    [focusOnClose, onConfirm, onOpenChange],
  );

  const actions = (
    <ConfirmActions
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      tone={tone}
      typedPhrase={typedPhrase}
      pending={pending}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  );

  if (desktop) {
    return (
      <AlertDialog open={open} onOpenChange={handleOpenChange}>
        <AlertDialogContent
          onOpenAutoFocus={handleOpenAutoFocus}
          onCloseAutoFocus={handleCloseAutoFocus}
          className="gap-6 bg-card p-6 data-[size=default]:sm:max-w-md"
        >
          <AlertDialogHeader className="gap-2">
            <AlertDialogTitle className={TITLE}>{title}</AlertDialogTitle>
            <AlertDialogDescription className="text-base">
              <MoneyProse text={consequence} />
            </AlertDialogDescription>
          </AlertDialogHeader>
          {actions}
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-autofocus -- vaul's prop: focus the modal sheet on open (dialog pattern)
    <Drawer open={open} onOpenChange={handleOpenChange} dismissible={!pending} autoFocus>
      <DrawerContent
        role="alertdialog"
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
        className="bg-card"
      >
        <DrawerHeader className="gap-2 px-5 pt-3 pb-5 text-left">
          <DrawerTitle className={TITLE}>{title}</DrawerTitle>
          <DrawerDescription className="text-base">
            <MoneyProse text={consequence} />
          </DrawerDescription>
        </DrawerHeader>
        <div className="px-5 pb-[max(20px,env(safe-area-inset-bottom))]">{actions}</div>
      </DrawerContent>
    </Drawer>
  );
}
