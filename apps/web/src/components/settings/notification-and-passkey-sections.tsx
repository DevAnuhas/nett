import type { PasskeysRead } from '@/lib/auth/passkey-items';
import { NotificationsSection } from './notifications-section';
import { PasskeysSection } from './passkeys-section';

export function NotificationAndPasskeySections({
  fixture,
  passkeys,
  today,
  demo,
}: {
  fixture: boolean;
  passkeys: PasskeysRead;
  today: string;
  demo: boolean;
}) {
  return (
    <>
      <NotificationsSection />
      <PasskeysSection fixture={fixture} initial={passkeys} today={today} demo={demo} />
    </>
  );
}
