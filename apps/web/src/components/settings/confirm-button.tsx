'use client';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { ActionResult } from '@/lib/data/result';
import { useHydrated } from '@/lib/use-hydrated';

interface ConfirmButtonProps {
  /** Accessible name of both the button and the confirming action, e.g. 'Revoke iPhone 15'. */
  label: string;
  visibleLabel: string;
  title: string;
  description: string;
  done: string;
  onConfirm: () => Promise<ActionResult<unknown>>;
}

/** A destructive action behind a confirmation. Both buttons carry the same accessible name. */
export function ConfirmButton({
  label,
  visibleLabel,
  title,
  description,
  done,
  onConfirm,
}: ConfirmButtonProps) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const handleConfirm = useCallback(() => {
    startTransition(async () => {
      const result = await onConfirm();
      setOpen(false);
      if (result.ok) toast(done);
      else toast(result.error.title, { description: result.error.message });
    });
  }, [done, onConfirm]);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={label} disabled={!hydrated} aria-busy={!hydrated}>
          {visibleLabel}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={handleConfirm}
            disabled={pending}
            aria-label={label}
          >
            {visibleLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
