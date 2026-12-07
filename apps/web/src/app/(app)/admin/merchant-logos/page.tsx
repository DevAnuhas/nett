import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { MerchantLogoReview } from './review';

export const metadata: Metadata = { title: 'Merchant logos', robots: { index: false, follow: false } };
const FALLBACK = <SectionSkeleton label="Loading merchant logos" rows={3} />;

export default function MerchantLogosPage() {
  return (
    <Suspense fallback={FALLBACK}>
      <MerchantLogoReview />
    </Suspense>
  );
}
