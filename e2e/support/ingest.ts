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
