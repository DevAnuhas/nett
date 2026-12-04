import type { Metadata } from 'next';
import { AccountDeleted } from '@/components/legal/account-deleted';

export const metadata: Metadata = { title: 'Account deleted' };

/** Where Delete account lands (D-107) when every file went with it. */
export default function AccountDeletedPage() {
  return <AccountDeleted filesLeft={false} />;
}
