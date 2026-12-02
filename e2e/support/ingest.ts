/** The iOS Shortcut's request, exactly: POST {text, sender, received_at} with the device token. */
import { e2eEnv } from './env.ts';

export interface SmsPayload {
  text: string;
  sender: string;
  received_at: string;
}

export async function postSms(
  deviceToken: string,
  sms: SmsPayload,
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${e2eEnv.functionsUrl}/ingest`, {
    method: 'POST',
    headers: { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(sms),
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // non-JSON body kept as text
  }
  return { status: res.status, body };
}

/** ISO 8601 "now" in Colombo time, like the Shortcut's Format Date (ISO 8601 with time). */
export function nowInColombo(): string {
  const now = new Date(Date.now() + 5.5 * 3_600_000);
  return `${now.toISOString().slice(0, 19)}+05:30`;
}

/**
 * Forwards a scenario SMS as if the phone received it now. The ingest endpoint accepts
 * `received_at` only within 7 days; the purchase date comes from the SMS text itself, so a
 * November SMS forwarded late still matches its November statement row.
 */
export async function forwardSms(
  deviceToken: string,
  sms: SmsPayload,
): Promise<{ status: number; body: unknown }> {
  return postSms(deviceToken, { ...sms, received_at: nowInColombo() });
}
