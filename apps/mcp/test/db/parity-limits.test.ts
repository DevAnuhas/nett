/** Parity (docs/mcp-server.md §4), on apps/mcp's xmcp build: the edges of a request. */
import { afterAll, beforeAll, describe } from 'vitest';
import { describeLimitParity } from '../../../../packages/mcp/test/parity/limits.ts';
import { builtApp } from '../built-app.ts';

describe('apps/mcp', () => {
  const app = builtApp();
  beforeAll(app.start);
  afterAll(app.stop);
  describeLimitParity(app.host);
});
