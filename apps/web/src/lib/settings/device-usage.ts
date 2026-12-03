/** What Settings → Devices says about each device: whether a shortcut uses it, and since when. */
import type { DeviceView } from '@nett/server/contracts.ts';
import { formatShortDate, formatTime, todayInZone } from '@/lib/format/dates';

export interface DeviceUsage {
  /** A shortcut has sent with this device's token (any request, test alerts included). */
  used: boolean;
  status: string;
  detail: string;
}

/**
 * From the device's own `lastUsedAt` (set whenever its token is accepted), so the shortcut's
 * device is shown, never guessed. The date is the owner's local one.
 */
export function deviceUsage(device: DeviceView, today: string, timeZone: string): DeviceUsage {
  const detail = `${device.smsCount} SMS · Token ${device.tokenPrefix}…`;
  if (device.lastUsedAt === null) {
    return { used: false, status: 'Not used by your shortcut yet', detail };
  }
  const day = formatShortDate(todayInZone(new Date(device.lastUsedAt), timeZone), today);
  return {
    used: true,
    status: `Used by your shortcut · last seen ${day}, ${formatTime(device.lastUsedAt, timeZone)}`,
    detail,
  };
}
