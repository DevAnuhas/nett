'use client';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { publicVapidKey } from '@/env';
import { isIos } from '@/lib/pwa/install';
import { base64UrlToBytes, pushState } from './keys';
import type { PushState } from './keys';

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return registration === undefined ? null : registration.pushManager.getSubscription();
}

async function detect(): Promise<PushState> {
  const nav: Navigator & { standalone?: boolean } = navigator;
  const supported =
    'serviceWorker' in navigator && 'PushManager' in globalThis && 'Notification' in globalThis;
  const subscription = supported ? await currentSubscription() : null;
  return pushState({
    supported,
    ios: isIos(nav.userAgent, nav.maxTouchPoints),
    standalone: nav.standalone === true || globalThis.matchMedia('(display-mode: standalone)').matches,
    hasKey: publicVapidKey() !== null,
    permission: supported ? Notification.permission : 'default',
    subscribed: subscription !== null,
  });
}

/** Web push for this device: subscribe through the service worker and tell nett where to send. */
export function usePush() {
  const [state, setState] = useState<PushState | 'checking'>('checking');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    startTransition(async () => {
      setState(await detect());
    });
  }, []);

  const turnOn = useCallback(() => {
    startTransition(async () => {
      setError(null);
      const key = publicVapidKey();
      const registration = await navigator.serviceWorker.getRegistration();
      if (key === null || registration === undefined) {
        setError('Alerts need the installed app. Open nett from your Home Screen and try again.');
        return;
      }
      if ((await Notification.requestPermission()) !== 'granted') {
        setState('denied');
        return;
      }
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(key),
      });
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      });
      if (res.ok) setState('on');
      else setError('nett could not save this device for alerts. Try again in a moment.');
    });
  }, []);

  const turnOff = useCallback(() => {
    startTransition(async () => {
      setError(null);
      const subscription = await currentSubscription();
      if (subscription !== null) {
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setState('off');
    });
  }, []);

  return { state, error, pending, turnOn, turnOff };
}
