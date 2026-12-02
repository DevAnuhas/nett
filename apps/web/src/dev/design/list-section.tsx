import { AccountList } from '@/components/home/account-list';
import { accounts, FIXTURE_TODAY } from '@/dev/fixtures';
import { DesignSection } from './design-section';

export function ListSection() {
  return (
    <DesignSection
      id="lists"
      title="Lists and rows"
      note="One card per group, rows divided by inset hairlines. Rows that navigate are links; the whole row is the target."
    >
      <div className="max-w-xl">
        <AccountList accounts={accounts} today={FIXTURE_TODAY} />
      </div>
    </DesignSection>
  );
}
