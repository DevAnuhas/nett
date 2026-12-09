'use client';
import { UserPlus } from 'lucide-react';
import { useCallback, useId, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { addPersonAction } from '@/lib/actions/people';
import { useFormSubmit } from '@/lib/use-form-submit';

function text(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

/** Add someone you share bills with. Their bank description lets repayments settle on their own. */
export function AddPersonSheet() {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const payeeHintId = useId();
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleSave = useCallback((data: FormData) => {
    const name = text(data, 'name');
    const payeePattern = text(data, 'payeePattern');
    if (name === '') return;
    startTransition(async () => {
      const result = await addPersonAction({
        name,
        payeePattern: payeePattern === '' ? undefined : payeePattern,
      });
      if (!result.ok) {
        toast(result.error.title, { description: result.error.message });
        return;
      }
      toast(`Added ${name}`);
      setOpen(false);
    });
  }, []);
  const { onSubmit: submit, ready } = useFormSubmit(handleSave);
  return (
    <>
      <Button onClick={handleOpen} disabled={!ready} aria-busy={!ready}>
        <UserPlus aria-hidden="true" />
        Add person
      </Button>
      <ResponsiveSheet
        open={open}
        onOpenChange={setOpen}
        title="Add a person"
        description="Someone you share bills with or lend to."
      >
        <form onSubmit={submit} className="flex flex-col gap-5">
          <Field>
            <FieldLabel htmlFor="person-name">Name</FieldLabel>
            <Input id="person-name" name="name" required autoComplete="off" />
          </Field>
          <Field>
            <FieldLabel htmlFor="person-payee">Bank description contains</FieldLabel>
            <Input
              id="person-payee"
              name="payeePattern"
              autoComplete="off"
              placeholder="K PERERA"
              aria-describedby={payeeHintId}
              className="uppercase placeholder:normal-case"
            />
            <FieldDescription id={payeeHintId}>
              Optional. How their name appears on your statement. Money from them then settles what they owe
              without asking.
            </FieldDescription>
          </Field>
          <Button type="submit" size="lg" disabled={pending || !ready} aria-busy={pending || !ready}>
            Save person
          </Button>
        </form>
      </ResponsiveSheet>
    </>
  );
}
