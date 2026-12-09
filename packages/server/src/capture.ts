import type { BankSmsCapture, CaptureDeviceHealth } from './contracts-capture.ts';
import type { Ctx } from './db.ts';
import { one } from './db.ts';
import { NettError } from './errors.ts';

interface HealthRow {
  id: string;
  name: string;
  revoked_at: Date | null;
  last_capture: Date | null;
  last_test: Date | null;
  unknown_count: number;
  security_count: number;
}

function captureStatus(row: HealthRow): CaptureDeviceHealth['status'] {
  if (row.revoked_at !== null) return 'revoked';
  return row.last_capture === null ? 'awaiting_first_capture' : 'received';
}

function latest(values: readonly (string | null)[]): string | null {
  let last: string | null = null;
  for (const value of values) {
    if (value !== null && (last === null || value > last)) last = value;
  }
  return last;
}

/** Capture evidence comes from accepted originals, separately from the last synthetic test. */
export async function bankSmsCapture(ctx: Ctx): Promise<BankSmsCapture> {
  const rows = await ctx.tx<HealthRow[]>`
    select d.id, d.name, d.revoked_at, sms.last_capture, test.last_test, sms.unknown_count,
           security.security_count
    from nett.devices d
    left join lateral (
      select
        max(o.created_at) filter (
          where o.parse->>'result' not in ('otp', 'unrecognised')
            and o.status in ('parsed', 'unrouted', 'ignored')
        ) as last_capture,
        count(*) filter (where o.parse->>'result' = 'unrecognised')::int as unknown_count
      from nett.originals o
      where (o.owner_id, o.device_id) = (d.owner_id, d.id) and o.kind = 'sms'
    ) sms on true
    left join lateral (
      select at as last_test from nett.audit_log
      where owner_id = d.owner_id and actor_type = 'device' and actor_id = d.id::text
        and action = 'ingest.test' and outcome = 'ok'
      order by at desc limit 1
    ) test on true
    left join lateral (
      -- A bound sender's security drops this phone sent (D-132); the audit row is all that is kept.
      select count(*)::int as security_count from nett.audit_log
      where owner_id = d.owner_id and actor_type = 'device' and actor_id = d.id::text
        and action = 'ingest.sms' and detail->>'outcome' = 'security'
    ) security on true
    order by d.revoked_at is not null, d.created_at desc, d.id`;
  const devices = rows.map((row): CaptureDeviceHealth => ({
    id: row.id,
    name: row.name,
    status: captureStatus(row),
    lastCaptureAt: row.last_capture?.toISOString() ?? null,
    lastTestAt: row.last_test?.toISOString() ?? null,
    unrecognisedCount: row.unknown_count,
    securityDroppedCount: row.security_count,
  }));
  return {
    devices,
    lastCaptureAt: latest(devices.map((d) => d.lastCaptureAt)),
    lastTestAt: latest(devices.map((d) => d.lastTestAt)),
  };
}

export interface CaptureFormatCount {
  day: string;
  bank: 'combank' | 'sampath' | 'other';
  shape: 'amount' | 'amount_date' | 'date' | 'unlabelled';
  messages: number;
}

export async function captureFormatCounts(ctx: Ctx): Promise<CaptureFormatCount[]> {
  const allowed = one(await ctx.tx<{ allowed: boolean }[]>`select nett.is_admin() as allowed`);
  if (!allowed.allowed) throw new NettError('not_found', 'Page not found.');
  return [
    ...(await ctx.tx<
      CaptureFormatCount[]
    >`select day::text, bank, shape, messages from nett.admin_capture_formats(${ctx.now})`),
  ];
}
