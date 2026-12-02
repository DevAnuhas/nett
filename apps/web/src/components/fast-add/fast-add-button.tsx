'use client';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { useFastAdd } from './fast-add-context';

/** The + in the tab bar, or "Add a payment" with its N shortcut in the sidebar. */
export function FastAddButton({ variant }: { variant: 'tab' | 'side' }) {
  const { open: handleOpen } = useFastAdd();
  if (variant === 'tab') {
    return (
      <span className="flex flex-1 items-center justify-center">
        <Button
          size="icon"
          onClick={handleOpen}
          aria-label="Add a payment"
          aria-keyshortcuts="N"
          className="size-12 rounded-full shadow-md"
        >
          <Plus aria-hidden="true" className="size-6" />
        </Button>
      </span>
    );
  }
  return (
    <Button
      variant="outline"
      onClick={handleOpen}
      aria-keyshortcuts="N"
      className="w-full justify-start gap-3 px-3"
    >
      <Plus aria-hidden="true" className="size-5" />
      <span className="flex-1 text-left">Add a payment</span>
      <Kbd aria-hidden="true">N</Kbd>
    </Button>
  );
}
