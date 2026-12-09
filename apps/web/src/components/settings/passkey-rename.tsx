'use client';
import { useCallback, useState, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { MAX_PASSKEY_NAME } from '@/lib/auth/passkey-name';
import type { ActionResult } from '@/lib/data/result';
import { showToast } from '@/lib/feedback/toasts';
import { useHydrated } from '@/lib/use-hydrated';
import { describedBy } from '@/lib/aria';

interface PasskeyRenameProps {
  id: string;
  name: string;
  onRename: (id: string, name: string) => Promise<ActionResult<null>>;
}

/**
 * Rename a passkey (the iPhone app's "Rename passkey": the name, up to 120 characters, Save). The
 * sheet stays open with the reason when GoTrue refuses it.
 */
export function PasskeyRename({ id, name, onRename }: PasskeyRenameProps) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(name);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const handleOpen = useCallback(() => {
    setDraft(name);
    setProblem(null);
    setOpen(true);
  }, [name]);
  const handleChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setDraft(event.currentTarget.value);
    setProblem(null);
  }, []);
  const handleSave = useCallback(() => {
    startTransition(async () => {
      const result = await onRename(id, draft);
      if (!result.ok) {
        setProblem(result.error.message);
        return;
      }
      setOpen(false);
      showToast('Passkey renamed');
    });
  }, [draft, id, onRename]);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Rename passkey ${name}`}
        onClick={handleOpen}
        disabled={!hydrated}
        aria-busy={!hydrated}
      >
        Rename
      </Button>
      <ResponsiveSheet open={open} onOpenChange={setOpen} title="Rename passkey">
        <form action={handleSave} className="flex flex-col gap-5">
          <Field data-invalid={problem !== null}>
            <FieldLabel htmlFor={`passkey-name-${id}`}>Name</FieldLabel>
            <Input
              id={`passkey-name-${id}`}
              value={draft}
              onChange={handleChange}
              maxLength={MAX_PASSKEY_NAME}
              autoComplete="off"
              aria-invalid={problem !== null}
              aria-describedby={describedBy(
                `passkey-name-${id}-hint`,
                problem !== null && `passkey-name-${id}-error`,
              )}
              data-autofocus
            />
            <FieldDescription id={`passkey-name-${id}-hint`}>
              Up to {MAX_PASSKEY_NAME} characters.
            </FieldDescription>
            {problem === null ? null : <FieldError id={`passkey-name-${id}-error`}>{problem}</FieldError>}
          </Field>
          <Button type="submit" size="lg" disabled={pending} aria-busy={pending}>
            Save
          </Button>
        </form>
      </ResponsiveSheet>
    </>
  );
}
