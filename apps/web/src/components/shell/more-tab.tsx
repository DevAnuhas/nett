'use client';
import { usePathname } from 'next/navigation';
import { MoreSheet } from './more-sheet';

/** The phone tab for everything that is not daily, aware of the current page. */
export function MoreTab() {
  return <MoreSheet pathname={usePathname()} />;
}
