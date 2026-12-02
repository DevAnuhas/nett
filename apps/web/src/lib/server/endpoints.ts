/** Public endpoints shown to the user (MCP server, SMS ingest). Request-time: reads env. */
import 'server-only';
import { publicEnv, uiFixturesEnabled } from '@/env';

const FIXTURE_PROJECT_URL = 'https://example-project.supabase.co';

function projectUrl(): string {
  if (uiFixturesEnabled()) return FIXTURE_PROJECT_URL;
  return publicEnv().NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/u, '');
}

export function mcpServerUrl(): string {
  return `${projectUrl()}/functions/v1/mcp`;
}

export function ingestUrl(): string {
  return `${projectUrl()}/functions/v1/ingest`;
}
