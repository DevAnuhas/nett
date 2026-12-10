'use client';
import { useCallback, useEffect, useState, useSyncExternalStore, useTransition } from 'react';
import { publicVapidKey } from '@/env';
import { isIos } from '@/lib/pwa/install';
import { base64UrlToBytes, pushState, pushStateAtOnce, rememberedOnOff } from './keys';
import type { PushEnvironmentAtOnce, PushState } from './keys';

/**
 * This device's last on or off, so the next visit shows it at once instead of "Checking this
 * device." and then a longer hint, which moved everything below the section (J16). A convenience
 * only: the check below always confirms or corrects it.
 */
export const PUSH_STATE_KEY = 'nett-push-state';

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return registration === undefined ? null : registration.pushManager.getSubscription();
}

/** Everything about this device that needs no wait: all but its subscription. */
function environmentNow(): PushEnvironmentAtOnce {
  const nav: Navigator & { standalone?: boolean } = navigator;
  const supported =
    'serviceWorker' in navigator && 'PushManager' in globalThis && 'Notification' in globalThis;
  return {
    supported,
    ios: isIos(nav.userAgent, nav.maxTouchPoints),
    standalone: nav.standalone === true || globalThis.matchMedia('(display-mode: standalone)').matches,
    hasKey: publicVapidKey() !== null,
    permission: supported ? Notification.permission : 'default',
  };
}

function readRemembered(): 'on' | 'off' | null {
  try {
    return rememberedOnOff(localStorage.getItem(PUSH_STATE_KEY));
  } catch {
    // Storage refused (a private window): nothing remembered.
    return null;
  }
}

function remember(state: PushState): void {
  try {
    if (state === 'on' || state === 'off') localStorage.setItem(PUSH_STATE_KEY, state);
    else localStorage.removeItem(PUSH_STATE_KEY);
  } catch {
    // Storage refused: the next visit checks again, as it always does.
  }
}

/**
 * What to show before the subscription is read: final for every state but on and off; for those,
 * this device's remembered answer; null when nothing is known yet (a first visit).
 */
function stateAtOnce(): PushState | null {
  return pushStateAtOnce(environmentNow()) ?? readRemembered();
}

/** Nothing to subscribe to: what stateAtOnce reads changes only through this hook. */
function subscribeNever(): () => void {
  return () => {
    // Nothing to undo.
  };
}

/** The server cannot know the device: "Checking this device.", as before. */
function onServer(): null {
  return null;
}

async function detect(): Promise<PushState> {
  const env = environmentNow();
  const atOnce = pushStateAtOnce(env);
  if (atOnce !== null) return atOnce;
  const subscription = await currentSubscription();
  return pushState({ ...env, subscribed: subscription !== null });
}

/**
 * Web push for this device: subscribe through the service worker and tell Nett where to send.
 * Its state is final on the first client render (the one hydration ends with, which also enables
 * the page's controls) wherever it can be: every state but on and off, and a remembered on or off.
 * Only a first visit's on or off waits for the subscription.
 */
export function usePush() {
  const atOnce = useSyncExternalStore(subscribeNever, stateAtOnce, onServer);
  const [checked, setChecked] = useState<PushState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const settle = useCallback((state: PushState) => {
    remember(state);
    setChecked(state);
  }, []);

  useEffect(() => {
    // Confirms what was shown at once, or corrects a remembered on or off that no longer holds. A
    // plain promise, not a transition: React keeps every async transition on the page pending until
    // all of them have finished, so a slow service worker would keep Start over's confirm, and every
    // other action, busy. A check that fails reads as a browser without alerts.
    let live = true;
    const check = async () => {
      let found: PushState = 'unsupported';
      try {
        found = await detect();
      } catch {
        // The service worker API refused (an insecure or restricted context): no alerts here.
      }
      if (live) settle(found);
    };
    // oxlint-disable-next-line no-void -- fire-and-forget; check catches every failure itself
    void check();
    return () => {
      live = false;
    };
  }, [settle]);

  const turnOn = useCallback(() => {
    startTransition(async () => {
      setError(null);
      const key = publicVapidKey();
      const registration = await navigator.serviceWorker.getRegistration();
      if (key === null || registration === undefined) {
        setError('Alerts need the installed app. Open Nett from your Home Screen and try again.');
        return;
      }
      if ((await Notification.requestPermission()) !== 'granted') {
        settle('denied');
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
      if (res.ok) settle('on');
      else setError('Nett could not save this device for alerts. Try again in a moment.');
    });
  }, [settle]);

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
      settle('off');
    });
  }, [settle]);

  const state: PushState | 'checking' = checked ?? atOnce ?? 'checking';
  // Until the check answers, what shows may be a remembered state: the switch waits for the answer,
  // so a late answer never overwrites the person's own turn on or off.
  return { state, confirmed: checked !== null, error, pending, turnOn, turnOff };
}
