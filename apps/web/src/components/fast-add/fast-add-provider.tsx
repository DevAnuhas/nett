'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { isEditableTarget } from '@/lib/questions/keys';
import { FastAddContext } from './fast-add-context';
import { FastAddSheet } from './fast-add-sheet';

/** Owns the one fast-add sheet: opened by the + buttons or the N key anywhere in the app. */
export function FastAddProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const api = useMemo(() => ({ open: handleOpen }), [handleOpen]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'n' && event.key !== 'N') return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('[role="dialog"]') !== null) return;
      event.preventDefault();
      setOpen(true);
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <FastAddContext value={api}>
      {children}
      <FastAddSheet open={open} onOpenChange={setOpen} />
    </FastAddContext>
  );
}
