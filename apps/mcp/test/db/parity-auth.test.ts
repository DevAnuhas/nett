/** Parity (docs/mcp-server.md §4), on apps/mcp's xmcp build: metadata, CORS, PAT and OAuth tokens. */
import { afterAll, beforeAll, describe } from 'vitest';
import { describeAuthParity } from '../../../../packages/mcp/test/parity/auth.ts';
import { builtApp } from '../built-app.ts';

describe('apps/mcp', () => {
  const app = builtApp();
  beforeAll(app.start);
  afterAll(app.stop);
  describeAuthParity(app.host);
});
