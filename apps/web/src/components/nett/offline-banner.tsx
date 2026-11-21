'use client';
import { useOffline } from 'next/offline';
import { OfflineNotice } from './offline-notice';

/**
 * Appears only while the connection is down. Next retries navigations and server actions on its
 * own when the network returns (experimental.useOffline), so the copy can promise exactly that.
 */
export function OfflineBanner() {
  const offline = useOffline();
  if (!offline) return null;
  return <OfflineNotice />;
}
