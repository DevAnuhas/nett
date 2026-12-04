import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/legal-page';
import { PrivacyCollection } from '@/components/legal/privacy-collection';
import { PrivacyRights } from '@/components/legal/privacy-rights';
import { PrivacySharing } from '@/components/legal/privacy-sharing';

export const metadata: Metadata = { title: 'Privacy (draft)' };

/**
 * The privacy notice, drafted for the owner's review (D-108). It covers each item Schedule V of
 * Sri Lanka's Personal Data Protection Act, No. 9 of 2022 lists for section 11, and section 26 on
 * cross-border data flow as substituted by Act No. 22 of 2025. docs/legal/pdpa.md maps every item
 * to its section here and says where the reading is unsure. Every sentence is draft wording.
 */
export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy"
      lead="What Nett keeps about you, why, where it is kept, for how long, and what you can ask for."
    >
      <PrivacyCollection />
      <PrivacySharing />
      <PrivacyRights />
    </LegalPage>
  );
}
