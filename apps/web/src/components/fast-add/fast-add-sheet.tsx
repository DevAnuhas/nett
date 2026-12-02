'use client';
import { useCallback, useEffect, useState, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import { pickerDataAction } from '@/lib/actions/picker';
import type { PickerData } from '@/lib/data/types';
import { parseFastAdd } from '@/lib/entries/fast-add';
import { useFastAddSubmit } from '@/lib/entries/use-fast-add';
import { FastAddAmount } from './fast-add-amount';
import { FastAddPhoto } from './fast-add-photo';
import { FastAddPlaces } from './fast-add-places';

interface FastAddSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ASK = 'ask';

/** "850 lunch", where it came from, what it was. A photo is kept for your agent to read. */
export function FastAddSheet({ open, onOpenChange }: FastAddSheetProps) {
  const [text, setText] = useState('');
  const [place, setPlace] = useState<string | null>(null);
  const [category, setCategory] = useState(ASK);
  const [photo, setPhoto] = useState<File | null>(null);
  const [picker, setPicker] = useState<PickerData | null>(null);
  const [, startTransition] = useTransition();
  const parsed = parseFastAdd(text, 'LKR');

  useEffect(() => {
    if (!open || picker !== null) return;
    startTransition(async () => {
      const result = await pickerDataAction();
      if (result.ok) setPicker(result.data);
    });
  }, [open, picker]);

  const cash = picker?.accounts.find((a) => a.systemRole === 'cash_wallet') ?? null;
  const placeId = place ?? cash?.id ?? null;

  const handleText = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setText(event.currentTarget.value);
  }, []);
  const handlePhoto = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setPhoto(event.currentTarget.files?.[0] ?? null);
  }, []);
  const reset = useCallback(() => {
    setText('');
    setPlace(null);
    setCategory(ASK);
    setPhoto(null);
  }, []);

  const done = useCallback(() => {
    reset();
    onOpenChange(false);
  }, [onOpenChange, reset]);
  const { submit, pending } = useFastAddSubmit(done);
  const handleAdd = useCallback(() => {
    if (parsed.minor === null) return;
    submit({
      minor: parsed.minor,
      description: parsed.description,
      accountId: placeId,
      categoryId: category === ASK ? null : category,
      photo,
    });
  }, [category, parsed.description, parsed.minor, photo, placeId, submit]);

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add a payment"
      description="Type the amount and what it was."
    >
      <form action={handleAdd} className="flex flex-col gap-5">
        <FastAddAmount text={text} parsed={parsed} onText={handleText} />
        <FastAddPlaces
          picker={picker}
          placeId={placeId}
          category={category}
          askValue={ASK}
          onPlace={setPlace}
          onCategory={setCategory}
        />
        <FastAddPhoto onPhoto={handlePhoto} />
        <Button type="submit" size="lg" disabled={parsed.minor === null || pending} aria-busy={pending}>
          {pending ? 'Adding' : 'Add payment'}
        </Button>
      </form>
    </ResponsiveSheet>
  );
}
