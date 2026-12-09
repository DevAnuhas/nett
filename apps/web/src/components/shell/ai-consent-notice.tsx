'use client';

import { usePathname } from 'next/navigation';
import { useCallback } from 'react';
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { AiConsentForm } from '@/components/settings/ai-consent-form';
import { useOpenOnArrival } from '@/lib/use-open-on-arrival';

/**
 * The one-time AI notice (docs/ai.md: AI does not run for someone until they have seen it). It
 * streams in after the page loads, so it opens only on arrival at a page where nothing is open,
 * never over a picker, sheet or field the person is using; else it waits for their next page.
 */
export function AiConsentNotice() {
  const [open, close] = useOpenOnArrival(usePathname());
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) close();
    },
    [close],
  );
  return (
    <ResponsiveSheet open={open} title={AI_DISCLOSURE.title} onOpenChange={handleOpenChange}>
      <AiConsentForm onResolved={close} />
    </ResponsiveSheet>
  );
}
