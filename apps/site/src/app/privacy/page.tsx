import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { LegalPage } from '@/components/legal/legal-page';
import { PrivacyCollection } from '@/components/legal/privacy-collection';
import { PrivacyDeletion } from '@/components/legal/privacy-deletion';
import { PrivacyNews } from '@/components/legal/privacy-news';
import { PrivacyPurposes } from '@/components/legal/privacy-purposes';
import { PrivacyRetention } from '@/components/legal/privacy-retention';
import { PrivacyRights } from '@/components/legal/privacy-rights';
import { PrivacySharing } from '@/components/legal/privacy-sharing';

export const metadata: Metadata = { title: 'Privacy (draft)', robots: { index: false } };

/**
 * The privacy notice, a draft for the owner's and a lawyer's review (D-108). It started as the web
 * app's draft and is the source from now on. It covers each item Schedule V of Sri Lanka's Personal
 * Data Protection Act, No. 9 of 2022 lists for section 11, and section 26 on cross-border data flow
 * as substituted by Act No. 22 of 2025 (docs/legal/pdpa.md maps every item and says where the
 * reading is unsure). Every sentence is draft wording.
 */
export default function PrivacyPage(): ReactElement {
  return (
    <LegalPage
      title="Privacy"
      lead="What Nett keeps about you, why, where it is kept, for how long, and what you can ask for."
    >
      <PrivacyCollection />
      <PrivacyPurposes />
      <PrivacySharing />
      <PrivacyNews />
      <PrivacyRetention />
      <PrivacyDeletion />
      <PrivacyRights />
    </LegalPage>
  );
}
