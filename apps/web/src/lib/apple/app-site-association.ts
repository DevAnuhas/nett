/**
 * Apple App Site Association (docs/ios/ARCHITECTURE.md §11): public/.well-known/apple-app-site-association
 * lets the iPhone app use this domain's passkeys (webcredentials) and open /auth/app/* links
 * (applinks). Apple's CDN fetches it signed out, so the proxy skips /.well-known/ and the file is
 * served as JSON (it has no extension). Pure: next.config.ts reads the headers from here.
 */

export const APP_SITE_ASSOCIATION_PATH = '/.well-known/apple-app-site-association';

export const APP_SITE_ASSOCIATION_HEADERS: readonly { key: string; value: string }[] = [
  { key: 'Content-Type', value: 'application/json' },
];
