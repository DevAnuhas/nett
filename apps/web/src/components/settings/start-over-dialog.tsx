'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useState, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { startOverAction } from '@/lib/actions/workspace';
import { isStartOverConfirmation, START_OVER_PHRASE } from '@/lib/settings/start-over';

/**
 * Start over's confirmation: type "start over" (the owner's words), then the destructive button
 * runs it and setup begins again. Other copy proposed: owner to confirm.
 */
export function StartOverDialog({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [pending, startTransition] = useTransition();
  const handleTyped = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setTyped(event.target.value);
  }, []);
  const handleOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) setTyped('');
  }, []);
  const handleStartOver = useCallback(() => {
    startTransition(async () => {
      const result = await startOverAction(typed);
      if (!result.ok) {
        toast(result.error.title, { description: result.error.message });
        return;
      }
      setOpen(false);
      router.push('/onboarding');
    });
  }, [router, typed]);
  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogTrigger asChild>
        <Button variant="destructive" className="self-start" disabled={disabled}>
          Start over
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Start over?</AlertDialogTitle>
          <AlertDialogDescription>
            Everything listed under Deletes goes, for good. Then you set nett up again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Field>
          <FieldLabel htmlFor="start-over-typed">Type “{START_OVER_PHRASE}” to confirm</FieldLabel>
          <Input
            id="start-over-typed"
            value={typed}
            onChange={handleTyped}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={handleStartOver}
            disabled={!isStartOverConfirmation(typed) || pending}
            aria-busy={pending}
          >
            Delete everything and start over
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
