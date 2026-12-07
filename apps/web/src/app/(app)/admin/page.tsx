import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { AdminContent } from './admin-content';

export const metadata: Metadata = { title: 'Nett admin', robots: { index: false, follow: false } };

const FALLBACK = <SectionSkeleton label="Loading admin" rows={3} />;

export default function AdminPage() {
  return (
    <Suspense fallback={FALLBACK}>
      <AdminContent />
    </Suspense>
  );
}
