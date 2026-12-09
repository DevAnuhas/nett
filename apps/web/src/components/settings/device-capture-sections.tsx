import type { loadSettings } from '@/lib/data/settings';
import { CaptureSection } from './capture-section';
import { DevicesSection } from './devices-section';
import { orFailed } from './section-failed';

export function DeviceCaptureSections({
  data,
  demo,
}: {
  data: Pick<Awaited<ReturnType<typeof loadSettings>>, 'viewer' | 'devices' | 'bankSms' | 'smsSenders'>;
  demo: boolean;
}) {
  const { today, timeZone } = data.viewer;
  return (
    <>
      {orFailed(data.devices, { id: 'devices', title: 'Devices' }, (devices) => (
        <DevicesSection devices={devices} today={today} timeZone={timeZone} demo={demo} />
      ))}
      {orFailed(data.bankSms, { id: 'capture', title: 'Nett Capture' }, (capture) => (
        <CaptureSection capture={capture} timeZone={timeZone} demo={demo} smsSenders={data.smsSenders} />
      ))}
    </>
  );
}
