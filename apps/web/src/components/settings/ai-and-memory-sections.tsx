import type { loadSettings } from '@/lib/data/settings';
import { AiSettingsSection } from './ai-settings-section';
import { MemorySection } from './memory-section';
import { orFailed } from './section-failed';

export function AiAndMemorySections({
  data,
}: {
  data: Pick<Awaited<ReturnType<typeof loadSettings>>, 'profile' | 'memory'>;
}) {
  return (
    <>
      {orFailed(data.profile, { id: 'ai', title: 'AI' }, (profile) => (
        <AiSettingsSection profile={profile} />
      ))}
      {orFailed(data.memory, { id: 'memory', title: 'What Nett remembers' }, (facts) => (
        <MemorySection facts={facts} />
      ))}
    </>
  );
}
