'use client';

import { useCallback, useState, useTransition } from 'react';
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import type { ProfileView } from '@nett/server/contracts.ts';
import { AiConsentForm } from './ai-consent-form';
import { SectionHeader } from '@/components/nett/section-header';
import { Button } from '@/components/ui/button';
import { updateProfileAction } from '@/lib/actions/settings';
import { problemToast } from '@/lib/feedback/toasts';

export function AiSettingsSection({ profile }: { profile: ProfileView }) {
  const [pending, startTransition] = useTransition();
  const [showDisclosure, setShowDisclosure] = useState(false);
  const canConsent = AI_DISCLOSURE.approved && AI_DISCLOSURE.version === profile.aiDisclosureVersion;

  const update = useCallback((aiEnabled: boolean) => {
    startTransition(async () => {
      const result = await updateProfileAction({ aiEnabled });
      if (result.ok) setShowDisclosure(false);
      else problemToast(result.error);
    });
  }, []);
  const close = useCallback(() => {
    setShowDisclosure(false);
  }, []);
  const toggle = useCallback(() => {
    if (!profile.aiConsented && canConsent) setShowDisclosure(true);
    else update(!profile.aiEnabled);
  }, [canConsent, profile.aiConsented, profile.aiEnabled, update]);

  let content = <p className="text-sm text-muted-foreground">AI is currently unavailable.</p>;
  if (profile.isDemo) {
    content = <p className="text-sm text-muted-foreground">AI is off in the public demo.</p>;
  } else if (showDisclosure) {
    content = <AiConsentForm onResolved={close} />;
  } else if (canConsent || (profile.aiEnabled && profile.aiConsented)) {
    let label = 'Review how Nett uses AI';
    if (profile.aiConsented) label = profile.aiEnabled ? 'Turn AI off' : 'Turn AI on';
    content = (
      <Button type="button" variant="outline" className="self-start" disabled={pending} onClick={toggle}>
        {label}
      </Button>
    );
  }

  return (
    <section id="ai" aria-labelledby="ai-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="ai-title" title="AI" />
      {content}
    </section>
  );
}
