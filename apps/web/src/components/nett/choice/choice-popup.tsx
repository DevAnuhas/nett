'use client';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { Drawer } from '@/components/ui/drawer';
import { Popover } from '@/components/ui/popover';
import { DESKTOP_SHEET_QUERY, useMediaQuery } from '@/lib/use-media-query';
import { ChoicePopupContext } from './choice-popup-context';

interface ChoicePopupProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The sheet's title on phones, the popover's name on desktop. */
  title: string;
  /** The popover matches the trigger's width by default; a calendar sizes itself. */
  fitTrigger?: boolean;
  /** A ChoicePopupTrigger and a ChoicePopupContent. */
  children: ReactNode;
}

/**
 * Where a Select, Combobox or DatePicker opens (UI run 6): a bottom sheet on phones (vaul: drag,
 * scrim and Esc close it) and a popover under the trigger from 768 px. Both move focus inside,
 * trap it, and return it to the trigger.
 */
export function ChoicePopup({ open, onOpenChange, title, fitTrigger = true, children }: ChoicePopupProps) {
  const desktop = useMediaQuery(DESKTOP_SHEET_QUERY);
  const context = useMemo(() => ({ desktop, title, fitTrigger }), [desktop, fitTrigger, title]);
  return (
    <ChoicePopupContext value={context}>
      {desktop ? (
        <Popover open={open} onOpenChange={onOpenChange}>
          {children}
        </Popover>
      ) : (
        // vaul leaves focus on the trigger unless told otherwise: the trigger is then behind the
        // modal (aria-hidden), typing filters nothing and Tab walks the page. autoFocus moves it in.
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- vaul's prop: focus the modal sheet on open (dialog pattern)
        <Drawer open={open} onOpenChange={onOpenChange} autoFocus>
          {children}
        </Drawer>
      )}
    </ChoicePopupContext>
  );
}
