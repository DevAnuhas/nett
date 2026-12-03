'use client';
import { ChevronDown } from 'lucide-react';
import { useCallback, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface DisclosureProps {
  /** The button's text, and so its accessible name. */
  label: string;
  children: ReactNode;
}

/** A quiet button that shows or hides what follows it. Collapsed until asked for. */
export function Disclosure({ label, children }: DisclosureProps) {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const toggle = useCallback(() => {
    setOpen((was) => !was);
  }, []);
  return (
    <>
      <Button
        variant="ghost"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={regionId}
        className="-ml-3 self-start text-muted-foreground"
      >
        {label}
        <ChevronDown aria-hidden="true" className={cn('transition-transform', open && 'rotate-180')} />
      </Button>
      <div id={regionId} hidden={!open}>
        {children}
      </div>
    </>
  );
}
