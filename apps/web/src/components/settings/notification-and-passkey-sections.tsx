import { NotificationsSection } from './notifications-section';
import { PasskeysSection } from './passkeys-section';

export function NotificationAndPasskeySections({
  fixture,
  today,
  demo,
}: {
  fixture: boolean;
  today: string;
  demo: boolean;
}) {
  return (
    <>
      <NotificationsSection />
      <PasskeysSection fixture={fixture} today={today} demo={demo} />
    </>
  );
}
