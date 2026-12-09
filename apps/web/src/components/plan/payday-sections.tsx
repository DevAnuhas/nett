import type { PlanView } from '@nett/server/contracts.ts';
import { loadSafeToSpend } from '@/lib/data/home';
import { getViewer } from '@/lib/data/viewer';
import type { PlaceOption } from '@/lib/data/types';
import { savingsProposal } from '@/lib/plan/this-payday';
import { PaydaySection } from './payday-section';
import { ThisPaydaySection } from './this-payday-section';

interface PaydaySectionsProps {
  plan: PlanView;
  accounts: PlaceOption[];
}

/**
 * "This payday" while the current cycle proposes savings (the iPhone app's), then Payday and
 * savings with today's Safe to spend on top. Safe to spend is read once per request (shared with
 * Home's loader); when it cannot be read there is nothing to decide here, and Questions still asks.
 */
export async function PaydaySections({ plan, accounts }: PaydaySectionsProps) {
  const [safe, viewer] = await Promise.all([loadSafeToSpend(), getViewer()]);
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const proposal = safe.ok ? savingsProposal(safe.data, plan, names) : null;
  return (
    <>
      {/* Decided, This payday leaves: focus goes to the next section's heading (Payday and savings). */}
      {proposal === null ? null : <ThisPaydaySection proposal={proposal} nextHeadingId="payday-title" />}
      <PaydaySection plan={plan} accounts={accounts} safe={safe.ok ? safe.data : null} today={viewer.today} />
    </>
  );
}
