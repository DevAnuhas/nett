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

/** What a device can tell at once: everything but its subscription, which is read asynchronously. */
export type PushEnvironmentAtOnce = Omit<PushEnvironment, 'subscribed'>;

/**
 * The state when it does not wait on the subscription: every state but on and off, decided by
 * pushState itself (so the order of its checks stays in one place). Null when only the
 * subscription can tell, which is exactly when pushState would answer on or off.
 */
export function pushStateAtOnce(env: PushEnvironmentAtOnce): Exclude<PushState, 'on' | 'off'> | null {
  const state = pushState({ ...env, subscribed: false });
  return state === 'on' || state === 'off' ? null : state;
}

/** An on or off this device remembered (its last answer), read back from storage; anything else is none. */
export function rememberedOnOff(value: string | null): 'on' | 'off' | null {
  return value === 'on' || value === 'off' ? value : null;
}
