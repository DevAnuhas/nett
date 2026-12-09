import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { LegalPage } from '@/components/legal/legal-page';
import { TermsRules } from '@/components/legal/terms-rules';
import { TermsService } from '@/components/legal/terms-service';

export const metadata: Metadata = { title: 'Terms (draft)', robots: { index: false } };

/**
 * The terms of use, a draft for the owner's and a lawyer's review (D-108). It started as the web
 * app's draft and is the source from now on. Every sentence is draft wording; no price is stated
 * anywhere on this website.
 */
export default function TermsPage(): ReactElement {
  return (
    <LegalPage title="Terms" lead="The agreement between you and Nett when you use it.">
      <TermsService />
      <TermsRules />
    </LegalPage>
  );
}
