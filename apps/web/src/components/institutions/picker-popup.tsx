'use client';
import type { ReactNode } from 'react';
import type { InstitutionKind } from '@nett/core/institutions.ts';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle, DrawerTrigger } from '@/components/ui/drawer';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { DESKTOP_SHEET_QUERY, useMediaQuery } from '@/lib/use-media-query';
import { InstitutionList } from './institution-list';
import { PICKER_COPY } from './picker-copy';

interface PickerPopupProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: InstitutionKind;
  options: readonly InstitutionOption[];
  selectedCode: string | null;
  onChoose: (code: string) => void;
  /** The trigger button; it becomes the Radix trigger (aria-expanded, aria-controls, focus return). */
  children: ReactNode;
}

/**
 * Where the picker's list opens: a bottom sheet on phones (vaul: drag, scrim and Esc close it) and
 * a popover under the trigger from 768 px. Both trap focus inside and return it to the trigger.
 */
export function PickerPopup({
  open,
  onOpenChange,
  kind,
  options,
  selectedCode,
  onChoose,
  children,
}: PickerPopupProps) {
  const desktop = useMediaQuery(DESKTOP_SHEET_QUERY);
  const title = PICKER_COPY[kind].choose;
  const list = (
    <InstitutionList kind={kind} options={options} selectedCode={selectedCode} onChoose={onChoose} />
  );
  if (desktop) {
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>{children}</PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={title}
          className="w-(--radix-popover-trigger-width) min-w-96 gap-2 p-2"
        >
          {list}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    // vaul leaves focus on the trigger unless told otherwise: the trigger is then behind the modal
    // (aria-hidden), typing filters nothing and Tab walks the page. autoFocus lands in the search.
    // oxlint-disable-next-line jsx-a11y/no-autofocus -- vaul's prop: focus the modal sheet on open (dialog pattern)
    <Drawer open={open} onOpenChange={onOpenChange} autoFocus>
      <DrawerTrigger asChild>{children}</DrawerTrigger>
      <DrawerContent className="max-h-[88dvh] bg-card">
        <DrawerHeader className="px-5 pt-3 pb-2 text-left">
          <DrawerTitle className="text-xl font-semibold tracking-tight">{title}</DrawerTitle>
        </DrawerHeader>
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          {list}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
