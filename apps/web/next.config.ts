import type { NextConfig } from 'next';
import {
  APP_SITE_ASSOCIATION_HEADERS,
  APP_SITE_ASSOCIATION_PATH,
} from './src/lib/apple/app-site-association';
import { LINK_PAGES } from './src/lib/auth/link-pages';
import { INSTITUTION_FILES_SOURCE, INSTITUTION_FILE_HEADERS } from './src/lib/institutions/files';
import { SHORTCUT_FILES_SOURCE, SHORTCUT_FILE_HEADERS } from './src/lib/shortcut/file';
import { WEBAUTHN_WELL_KNOWN_HEADERS, WEBAUTHN_WELL_KNOWN_PATH } from './src/lib/webauthn/related-origins';

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace packages ship TypeScript source (with .ts import extensions, for Deno parity).
  transpilePackages: ['@nett/core', '@nett/server', '@nett/mcp'],
  serverExternalPackages: ['postgres'],
  // Screens are reviewed via screenshots; the floating dev badge would sit on top of the tab bar.
  devIndicators: false,
  experimental: {
    // Retries navigations and server actions when the connection returns; powers useOffline().
    useOffline: true,
    // Statement exports (CSV/XLSX) go through a server action.
    serverActions: { bodySizeLimit: '5mb' },
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      // Email link landings carry a live token until the tap (lib/auth/link-pages.ts). After the
      // global rule, so it wins.
      ...LINK_PAGES.map((source) => ({
        source,
        headers: [{ key: 'Referrer-Policy', value: 'same-origin' }],
      })),
      // Bank and wallet logos: inert when a file is opened on its own (D-050).
      { source: INSTITUTION_FILES_SOURCE, headers: [...INSTITUTION_FILE_HEADERS] },
      // The signed iPhone Shortcut: versioned, public, downloaded as nett.shortcut.
      { source: SHORTCUT_FILES_SOURCE, headers: [...SHORTCUT_FILE_HEADERS] },
      // The iPhone app's passkeys and links: JSON without a file extension (docs/ios §11).
      { source: APP_SITE_ASSOCIATION_PATH, headers: [...APP_SITE_ASSOCIATION_HEADERS] },
      // Passkeys of the RP ID used from the other production origin (D-104): JSON, no extension.
      { source: WEBAUTHN_WELL_KNOWN_PATH, headers: [...WEBAUTHN_WELL_KNOWN_HEADERS] },
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
