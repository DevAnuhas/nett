'use client';
import { createContext, use } from 'react';

export const PlanSheetClose = createContext<() => void>(() => {
  // Outside a sheet there is nothing to close.
});

export function usePlanSheetClose(): () => void {
  return use(PlanSheetClose);
}
