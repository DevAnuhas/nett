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
import { ConfirmActions } from './confirm-actions';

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
  /** Runs the action. The sheet stays open and busy until it settles, then closes. */
  onConfirm: () => Promise<void>;
}

const TITLE = 'text-xl font-semibold tracking-tight';

/**
 * nett's one confirmation (UI run 6): a bottom sheet on phones, a centred dialog from 768 px, both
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
}: ConfirmSheetProps) {
  const desktop = useMediaQuery(DESKTOP_SHEET_QUERY);
  const { handleOpenAutoFocus, handleCloseAutoFocus } = useSheetFocus();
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
  const handleConfirm = useCallback(() => {
    startTransition(async () => {
      await onConfirm();
      onOpenChange(false);
    });
  }, [onConfirm, onOpenChange]);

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
            <AlertDialogDescription className="text-base">{consequence}</AlertDialogDescription>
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
          <DrawerDescription className="text-base">{consequence}</DrawerDescription>
        </DrawerHeader>
        <div className="px-5 pb-[max(20px,env(safe-area-inset-bottom))]">{actions}</div>
      </DrawerContent>
    </Drawer>
  );
}
