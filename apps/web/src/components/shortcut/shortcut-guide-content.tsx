import { PARSERS } from '@nett/core/parsers/index.ts';
import {
  SHORTCUT_ALERT_PATTERN,
  SHORTCUT_CODE_LEFT_PATTERN,
  SHORTCUT_MANUAL_CLEANUP_PATTERN,
} from '@nett/core/parsers/shortcut.ts';
import { ErrorState } from '@/components/nett/error-state';
import { loadDevices, loadProfile } from '@/lib/data/settings';
import { getViewer } from '@/lib/data/viewer';
import { ingestUrl } from '@/lib/server/endpoints';
import { guideDevices } from '@/lib/shortcut/devices';
import { ShortcutGuide } from './shortcut-guide';

const BANKS = PARSERS.map((p) => p.displayName);

interface ShortcutGuideContentProps {
  /** `?device=<id>`: the device just added in Settings. Ignored unless it is an active device. */
  searchParams: Promise<{ device?: string | string[] }>;
}

export async function ShortcutGuideContent({ searchParams }: ShortcutGuideContentProps) {
  const [params, loaded, profile, viewer] = await Promise.all([
    searchParams,
    loadDevices(),
    loadProfile(),
    getViewer(),
  ]);
  if (!loaded.ok) return <ErrorState error={loaded.error} />;
  const { devices, initialDeviceId, setupDeviceId } = guideDevices(loaded.data, params.device);
  // When the profile cannot be read, offer the button: the server still refuses it in the demo.
  const demo = profile.ok && profile.data.isDemo;
  return (
    <ShortcutGuide
      devices={devices}
      initialDeviceId={initialDeviceId}
      setupDeviceId={setupDeviceId}
      timeZone={viewer.timeZone}
      demo={demo}
      banks={BANKS}
      alertPattern={SHORTCUT_ALERT_PATTERN}
      cleanupPattern={SHORTCUT_MANUAL_CLEANUP_PATTERN}
      codePattern={SHORTCUT_CODE_LEFT_PATTERN}
      ingestUrl={ingestUrl()}
    />
  );
}
