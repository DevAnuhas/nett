import { loadSettings } from '@/lib/data/settings';
import { getViewer } from '@/lib/data/viewer';
import { ActivitySection } from './activity-section';
import { AgentsSection } from './agents-section';
import { DevicesSection } from './devices-section';
import { NotificationsSection } from './notifications-section';
import { PasskeysSection } from './passkeys-section';
import { ProfileSection } from './profile-section';
import { orFailed } from './section-failed';
import { SignOutSection } from './sign-out-section';

export async function SettingsContent() {
  const [viewer, data] = await Promise.all([getViewer(), loadSettings()]);
  const { today, timeZone } = viewer;
  return (
    <div className="flex flex-col gap-(--nett-section-gap)">
      {orFailed(data.profile, { id: 'profile', title: 'Profile' }, (profile) => (
        <ProfileSection profile={profile} />
      ))}
      {orFailed(data.devices, { id: 'devices', title: 'Devices' }, (devices) => (
        <DevicesSection devices={devices} today={today} timeZone={timeZone} />
      ))}
      {orFailed(data.agents, { id: 'agents', title: 'Agents' }, (agents) => (
        <AgentsSection tokens={agents.tokens} grants={agents.grants} today={today} />
      ))}
      <NotificationsSection />
      <PasskeysSection fixture={viewer.kind === 'fixture'} today={today} />
      {orFailed(data.audit, { id: 'activity', title: 'Activity log' }, (entries) => (
        <ActivitySection entries={entries} today={today} timeZone={timeZone} />
      ))}
      <SignOutSection email={viewer.email} />
    </div>
  );
}
