'use client';
import { createContext, useContext } from 'react';

/** What a ChoicePopup's trigger and content need: sheet or popover, and its title. */
export interface ChoicePopupContextValue {
  desktop: boolean;
  title: string;
  fitTrigger: boolean;
}

export const ChoicePopupContext = createContext<ChoicePopupContextValue>({
  desktop: false,
  title: '',
  fitTrigger: true,
});

export function useChoicePopup(): ChoicePopupContextValue {
  return useContext(ChoicePopupContext);
}
