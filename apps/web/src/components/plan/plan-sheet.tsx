'use client';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import { PlanSheetClose } from './plan-sheet-context';
import { useHydrated } from '@/lib/use-hydrated';

interface PlanSheetProps {
  trigger: string;
  /** The trigger's accessible name when its visible text needs the row's name ("Edit Salary"). */
  label?: string;
  title: string;
  description?: string;
  icon?: LucideIcon;
  variant?: 'default' | 'outline' | 'ghost';
  children: ReactNode;
}

/** A button that opens one Plan form in a sheet; the form closes it when saved. */
export function PlanSheet({
  trigger,
  label,
  title,
  description,
  icon: Icon,
  variant = 'outline',
  children,
}: PlanSheetProps) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);
  return (
    <>
      <Button
        variant={variant}
        size="sm"
        onClick={handleOpen}
        disabled={!hydrated}
        aria-busy={!hydrated}
        aria-label={label}
      >
        {Icon === undefined ? null : <Icon aria-hidden="true" />}
        {trigger}
      </Button>
      <ResponsiveSheet open={open} onOpenChange={setOpen} title={title} description={description}>
        <PlanSheetClose value={handleClose}>{open ? children : null}</PlanSheetClose>
      </ResponsiveSheet>
    </>
  );
}
