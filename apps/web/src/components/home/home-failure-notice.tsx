import { ErrorState } from '@/components/nett/error-state';
import { loadHomeHealth } from '@/lib/data/home';

/** One calm notice when two or more Home sections failed (they then render nothing themselves). */
export async function HomeFailureNotice() {
  const { notice } = await loadHomeHealth();
  return notice === null ? null : <ErrorState error={notice} className="mb-6" />;
}
