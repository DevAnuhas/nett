'use client';
import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ErrorState } from '@/components/nett/error-state';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import type { EntryDirection } from '@/lib/entries/entry-form';
import { useAddForm } from '@/lib/entries/use-add-form';
import { useFastAddSubmit } from '@/lib/entries/use-fast-add';
import { FastAddAmount } from './fast-add-amount';
import { FastAddFields } from './fast-add-fields';
import { FastAddKind } from './fast-add-kind';

interface FastAddSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Add a spend or money in: "850 lunch", where it was paid from or into, what it was, the day, and
 * optionally a person and a project (the iPhone app's fields, D-072). The one button names the
 * outcome ("Add Rs 850.00 spend"); after it, a toast offers Undo (D-070).
 */
export function FastAddSheet({ open, onOpenChange }: FastAddSheetProps) {
  const form = useAddForm(open);
  const { data, choices, view, change, reset } = form;
  const [photo, setPhoto] = useState<File | null>(null);

  const handleText = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      change({ text: event.currentTarget.value });
    },
    [change],
  );
  const handleDirection = useCallback(
    (direction: EntryDirection) => {
      change({ direction });
    },
    [change],
  );
  const done = useCallback(() => {
    reset();
    setPhoto(null);
    onOpenChange(false);
  }, [onOpenChange, reset]);
  const { submit, pending } = useFastAddSubmit(done);
  const handleAdd = useCallback(() => {
    if (view.input !== null) submit({ input: view.input, typed: view.parsed.description, photo });
  }, [photo, submit, view.input, view.parsed.description]);

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add a payment"
      description="Type the amount and what it was."
    >
      <form action={handleAdd} className="flex flex-col gap-5">
        {form.loadError !== null && data === null ? <ErrorState error={form.loadError} compact /> : null}
        <FastAddKind direction={choices.direction} onDirection={handleDirection} />
        <FastAddAmount
          text={choices.text}
          parsed={view.parsed}
          currency={view.currency}
          direction={choices.direction}
          onText={handleText}
        />
        <FastAddFields form={form} photo={photo} onPhoto={setPhoto} />
        {view.problem === null ? null : (
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {view.problem}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          wrap
          disabled={data === null || view.input === null || pending}
          aria-busy={pending}
        >
          {pending ? 'Adding' : view.label}
        </Button>
      </form>
    </ResponsiveSheet>
  );
}
