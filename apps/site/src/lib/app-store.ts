/**
 * Whether the iPhone app is on the App Store yet, from the one constant that says so
 * (APP_STORE_URL in lib/site.ts). Every page that mentions the app asks here, so setting that
 * constant turns the whole website from "coming" to the real link at once.
 */
import { APP_STORE_AVAILABILITY, APP_STORE_NAME, APP_STORE_URL } from '@/lib/site';

export type AppStoreState =
  | { listed: false; name: string; availability: string }
  | { listed: true; url: string; appId: string; name: string; availability: string };

/** Apple's own listing address, and nothing else: a link shown under Apple's badge must go to the App Store. */
const LISTING = /^https:\/\/apps\.apple\.com\/[a-z]{2}\/app\/[a-z0-9-]+\/id(?<appId>\d+)(?:\?[\w=&.-]*)?$/u;

export function appStoreState(url: string | null = APP_STORE_URL): AppStoreState {
  const about = { name: APP_STORE_NAME, availability: APP_STORE_AVAILABILITY };
  if (url === null) return { listed: false, ...about };
  const appId = LISTING.exec(url)?.groups?.appId;
  if (appId === undefined) {
    throw new Error(
      'APP_STORE_URL must be an https://apps.apple.com/<country>/app/<name>/id<number> address',
    );
  }
  return { listed: true, url, appId, ...about };
}

/**
 * The website's one action, from that one setting: before the listing, "Get Nett" leads to the
 * download page, which says where things stand; once listed, it is the listing itself.
 */
export function primaryAction(store: AppStoreState = appStoreState()): { href: string; label: string } {
  return store.listed
    ? { href: store.url, label: 'Download for iPhone' }
    : { href: '/download', label: 'Get Nett' };
}
