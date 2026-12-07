import { loadSettings } from '@/lib/data/settings';
import { AiAndMemorySections } from './ai-and-memory-sections';
import { AccountsSection } from './accounts-section';
import { ActivitySection } from './activity-section';
import { AgentsSection } from './agents-section';
import { DevicesSection } from './devices-section';
import { NotificationAndPasskeySections } from './notification-and-passkey-sections';
import { ProfileSection } from './profile-section';
import { orFailed } from './section-failed';
import { ClosingSections } from './closing-sections';

export async function SettingsContent() {
  const data = await loadSettings();
  const { viewer } = data;
  const { now, today, timeZone } = viewer;
  // When the profile cannot be read, offer the actions: the server still refuses them in the demo.
  const demo = data.profile.ok && data.profile.data.isDemo;
  return (
    <div className="flex flex-col gap-(--nett-section-gap)">
      {orFailed(data.profile, { id: 'profile', title: 'Profile' }, (profile) => (
        <ProfileSection profile={profile} today={today} />
      ))}
      {orFailed(data.places, { id: 'accounts', title: 'Accounts' }, (places) => (
        <AccountsSection places={places} />
      ))}
      {orFailed(data.devices, { id: 'devices', title: 'Devices' }, (devices) => (
        <DevicesSection devices={devices} today={today} timeZone={timeZone} demo={demo} />
      ))}
      {orFailed(data.agents, { id: 'agents', title: 'Agents' }, (agents) => (
        <AgentsSection
          tokens={agents.tokens}
          grants={agents.grants}
          now={now}
          today={today}
          timeZone={timeZone}
          demo={demo}
        />
      ))}
      <AiAndMemorySections data={data} />
      <NotificationAndPasskeySections fixture={viewer.kind === 'fixture'} today={today} demo={demo} />
      {orFailed(data.audit, { id: 'activity', title: 'Activity log' }, (entries) => (
        <ActivitySection entries={entries} today={today} timeZone={timeZone} />
      ))}
      <ClosingSections
        email={viewer.email}
        demo={demo}
        today={today}
        startOver={data.startOver.ok ? data.startOver.data : null}
      />
    </div>
  );
}
