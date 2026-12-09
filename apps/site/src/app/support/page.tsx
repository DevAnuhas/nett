import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { LegalPage } from '@/components/legal/legal-page';
import { SupportContent } from '@/components/legal/support-content';

export const metadata: Metadata = { title: 'Help and support (draft)' };

/** How to get help, a draft for the owner's review (D-108). It started as the web app's draft and is the source from now on. */
export default function SupportPage(): ReactElement {
  return (
    <LegalPage
      title="Help and support"
      lead="Getting help, signing in, deleting your account, and where your data lives."
    >
      <SupportContent />
    </LegalPage>
  );
}
