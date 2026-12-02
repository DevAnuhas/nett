'use server';
/** Polled by the Shortcut guide: has this device sent anything since `since`? Read-only, not audited. */
import { z } from 'zod';
import { access } from '@nett/server';
import { load } from '@/lib/data/load';
import type { Loaded } from '@/lib/data/load';
import { uiError } from '@/lib/ui-error';

export interface DeviceStatus {
  heardFrom: boolean;
  lastUsedAt: string | null;
}

const INPUT = z.object({ deviceId: z.uuid(), since: z.iso.datetime({ offset: true }) });

/** Fixture devices "hear" a first message five seconds after the guide starts listening. */
const FIXTURE_DELAY_MS = 5000;

export async function deviceStatusAction(input: unknown): Promise<Loaded<DeviceStatus>> {
  const parsed = INPUT.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const since = Date.parse(parsed.data.since);
  return load({
    name: 'settings.device_status',
    real: async (ctx) => {
      const devices = await access.listDevices(ctx);
      const device = devices.find((d) => d.id === parsed.data.deviceId);
      const lastUsedAt = device?.lastUsedAt ?? null;
      return { heardFrom: lastUsedAt !== null && Date.parse(lastUsedAt) >= since, lastUsedAt };
    },
    fixture: () => {
      const heardFrom = Date.now() - since >= FIXTURE_DELAY_MS;
      return { heardFrom, lastUsedAt: heardFrom ? new Date().toISOString() : null };
    },
  });
}
