import { knownSenders } from '@nett/core/parsers/index.ts';
import { ErrorState } from '@/components/nett/error-state';
import { loadDevices } from '@/lib/data/settings';
import { getViewer } from '@/lib/data/viewer';
import { ingestUrl } from '@/lib/server/endpoints';
import { SHORTCUT_OTP_PATTERN } from '@nett/core/parsers/shortcut.ts';
import { guideDevices } from '@/lib/shortcut/devices';
import { senderPattern } from '@/lib/shortcut/senders';
import { ShortcutGuide } from './shortcut-guide';

const SENDERS = knownSenders();
const SENDER_PATTERN = senderPattern(SENDERS);

interface ShortcutGuideContentProps {
  /** `?device=<id>`: the device just added in Settings. Ignored unless it is an active device. */
  searchParams: Promise<{ device?: string | string[] }>;
}

export async function ShortcutGuideContent({ searchParams }: ShortcutGuideContentProps) {
  const [params, loaded, viewer] = await Promise.all([searchParams, loadDevices(), getViewer()]);
  if (!loaded.ok) return <ErrorState error={loaded.error} />;
  const { devices, initialDeviceId } = guideDevices(loaded.data, params.device);
  return (
    <ShortcutGuide
      devices={devices}
      initialDeviceId={initialDeviceId}
      senders={SENDERS}
      senderPattern={SENDER_PATTERN}
      otpPattern={SHORTCUT_OTP_PATTERN}
      ingestUrl={ingestUrl()}
      timeZone={viewer.timeZone}
    />
  );
}
