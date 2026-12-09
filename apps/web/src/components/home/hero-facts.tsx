'use client';
import { Info } from 'lucide-react';
import { useCallback, useId, useState } from 'react';
import { MoneyProse } from '@/components/nett/money-prose';
import { Button } from '@/components/ui/button';
import { useHydrated } from '@/lib/use-hydrated';

interface HeroFactsProps {
  /** 'Rs 146,493 left · 24 days to 26 Dec' */
  facts: string;
  /** Revealed on request: the one-line explanation of the number. */
  detail: string;
}

/**
 * The two facts under the hero, plus a quiet disclosure for what they leave out. A real button
 * (44 px, named, keyboard and touch), never a hover-only tooltip.
 */
export function HeroFacts({ facts, detail }: HeroFactsProps) {
  const [open, setOpen] = useState(false);
  const hydrated = useHydrated();
  const detailId = useId();
  const handleToggle = useCallback(() => {
    setOpen((was) => !was);
  }, []);
  return (
    <div className="flex flex-col">
      <p className="flex items-center gap-0.5 text-muted-foreground">
        {/* Wraps between words; each amount stays whole. */}
        <span className="tabular-nums">
          <MoneyProse text={facts} />
        </span>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleToggle}
          disabled={!hydrated}
          aria-busy={!hydrated}
          aria-expanded={open}
          aria-controls={detailId}
          aria-label="How this is worked out"
          className="-my-3 text-subtle hover:text-foreground"
        >
          <Info aria-hidden="true" className="size-4" />
        </Button>
      </p>
      <p id={detailId} hidden={!open} className="text-sm text-muted-foreground">
        <MoneyProse text={detail} />
      </p>
    </div>
  );
}
