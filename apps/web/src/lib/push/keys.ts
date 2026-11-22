/** VAPID public keys arrive base64url-encoded; PushManager wants the raw bytes. Pure. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.codePointAt(i) ?? 0;
  return bytes;
}

export type PushState = 'unsupported' | 'needs-install' | 'not-configured' | 'denied' | 'off' | 'on';

export interface PushEnvironment {
  supported: boolean;
  ios: boolean;
  standalone: boolean;
  hasKey: boolean;
  permission: 'default' | 'granted' | 'denied';
  subscribed: boolean;
}

/** What to show for web push on this device. iOS only delivers push to the installed app. */
export function pushState(env: PushEnvironment): PushState {
  if (env.ios && !env.standalone) return 'needs-install';
  if (!env.supported) return 'unsupported';
  if (!env.hasKey) return 'not-configured';
  if (env.permission === 'denied') return 'denied';
  return env.subscribed ? 'on' : 'off';
}
