'use client';

import { useCallback, useTransition } from 'react';
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { AiDisclosureCopy } from '@/components/legal/ai-disclosure-copy';
import { Button } from '@/components/ui/button';
import { updateProfileAction } from '@/lib/actions/settings';
import { problemToast } from '@/lib/feedback/toasts';

export function AiConsentForm({ onResolved }: { onResolved: () => void }) {
  const [pending, startTransition] = useTransition();

  const resolve = useCallback(
    (agreed: boolean) => {
      startTransition(async () => {
        const result = await updateProfileAction({
          aiEnabled: agreed,
          ...(agreed ? { aiConsent: { version: AI_DISCLOSURE.version } } : {}),
        });
        if (result.ok) onResolved();
        else problemToast(result.error);
      });
    },
    [onResolved],
  );
  const agree = useCallback(() => {
    resolve(true);
  }, [resolve]);
  const decline = useCallback(() => {
    resolve(false);
  }, [resolve]);

  return (
    <div className="flex flex-col gap-3">
      <AiDisclosureCopy />
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={pending} onClick={agree}>
          Agree and turn on
        </Button>
        <Button type="button" variant="outline" disabled={pending} onClick={decline}>
          Not now
        </Button>
      </div>
    </div>
  );
}
