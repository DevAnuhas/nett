import type { Metadata } from 'next';
import { AccountDeleted } from '@/components/legal/account-deleted';

export const metadata: Metadata = { title: 'Account deleted' };

/** Where Delete account lands (D-107) when the sweep after the account failed: a file may be left. */
export default function AccountDeletedFilesLeftPage() {
  return <AccountDeleted filesLeft />;
}
