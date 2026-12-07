'use client';

import { useCallback, useState } from 'react';
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { AiConsentForm } from '@/components/settings/ai-consent-form';

export function AiConsentNotice() {
  const [open, setOpen] = useState(true);
  const resolve = useCallback(() => {
    setOpen(false);
  }, []);
  return (
    <ResponsiveSheet open={open} title={AI_DISCLOSURE.title} onOpenChange={setOpen}>
      <AiConsentForm onResolved={resolve} />
    </ResponsiveSheet>
  );
}
