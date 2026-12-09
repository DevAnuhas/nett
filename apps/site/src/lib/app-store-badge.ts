/**
 * Apple's "Download on the App Store" badge: Apple's own artwork, unchanged, shown only once the
 * app is listed (lib/app-store.ts). Its use follows Apple's App Store marketing guidelines
 * (https://developer.apple.com/app-store/marketing/guidelines/): the black badge, never altered or
 * recoloured, at least 40 px high, with clear space of a quarter of its height on every side, and
 * linking only to the app's page on the App Store.
 *
 * app-store-badge.test.ts holds the file to the bytes Apple serves.
 */
export const APP_STORE_BADGE = {
  file: 'download-on-the-app-store.svg',
  src: '/badges/download-on-the-app-store.svg',
  /** Apple's wording for the badge, which is also what a screen reader says. */
  alt: 'Download on the App Store',
  /** Where Apple serves it (Marketing Resources and Identity Guidelines, read 10 Dec 2026). */
  source: 'https://tools.applemediaservices.com/api/badges/download-on-the-app-store/black/en-us?size=250x83',
  sha256: 'a26fc5b38380272c92e9019a2eb8b45542a66814b3e2b203772db8904b9fb99f',
  /** The size it is shown at: the artwork's own shape (119.66 by 40), never under Apple's 40 high. */
  width: 162,
  height: 54,
} as const;
