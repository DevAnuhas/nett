'use client';
import type { ReactNode } from 'react';
import { DrawerTrigger } from '@/components/ui/drawer';
import { PopoverTrigger } from '@/components/ui/popover';
import { useChoicePopup } from './choice-popup-context';

/** The button that opens a ChoicePopup; it becomes the Radix trigger (aria-expanded, focus return). */
export function ChoicePopupTrigger({ children }: { children: ReactNode }) {
  const { desktop } = useChoicePopup();
  return desktop ? (
    <PopoverTrigger asChild>{children}</PopoverTrigger>
  ) : (
    <DrawerTrigger asChild>{children}</DrawerTrigger>
  );
}
