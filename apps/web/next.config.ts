import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace packages ship TypeScript source (with .ts import extensions, for Deno parity).
  transpilePackages: ['@nett/core', '@nett/server', '@nett/mcp'],
  serverExternalPackages: ['postgres'],
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
