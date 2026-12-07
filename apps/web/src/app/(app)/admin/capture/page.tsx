import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { CaptureFormats } from './formats';

export const metadata: Metadata = { title: 'Bank SMS formats', robots: { index: false, follow: false } };
const FALLBACK = <SectionSkeleton label="Loading Bank SMS formats" rows={3} />;

export default function AdminCapturePage() {
  return (
    <Suspense fallback={FALLBACK}>
      <CaptureFormats />
    </Suspense>
  );
}
