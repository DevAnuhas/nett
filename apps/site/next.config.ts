import type { NextConfig } from 'next';
import { INSTITUTION_FILES_SOURCE } from './src/lib/institution-files';
import { DATA_CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from './src/lib/security/headers';

/** Data, not pages: nothing loads, nothing runs, and a file opened on its own is never sniffed into one. */
const DATA_HEADERS = [{ key: 'Content-Security-Policy', value: DATA_CONTENT_SECURITY_POLICY }];

/**
 * A bank logo opened on its own is a document on Nett's origin: it gets nothing beyond the inline
 * styles an SVG may carry, in a sandbox (the web app serves its copies the same way, D-050).
 */
const LOGO_HEADERS = [
  { key: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" },
];

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source (with .ts import extensions, for Deno parity).
  transpilePackages: ['@nett/core', '@nett/tokens'],
  poweredByHeader: false,
  // Screens are reviewed via screenshots; the floating dev badge would sit on top of them.
  devIndicators: false,
  // Blog posts are read from content/blog at request time, so the files travel with the pages. Every
  // page's layout also asks whether anything is published; Next's own tracing carries the folder to
  // those routes (seen in each route's .nft.json), and the layout treats an unreadable folder as "no posts".
  outputFileTracingIncludes: {
    '/blog': ['./content/blog/**'],
    '/blog/[slug]': ['./content/blog/**'],
  },
  async redirects() {
    return [
      // www answers with a 308 to the apex, same path (docs/domains.md).
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www.nettsavings.com' }],
        destination: 'https://nettsavings.com/:path*',
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      // Pages also get a Content-Security-Policy with a per-request nonce, from src/proxy.ts.
      { source: '/(.*)', headers: [...SECURITY_HEADERS] },
      { source: '/mcp/tools.json', headers: DATA_HEADERS },
      { source: INSTITUTION_FILES_SOURCE, headers: LOGO_HEADERS },
    ];
  },
};

export default nextConfig;
