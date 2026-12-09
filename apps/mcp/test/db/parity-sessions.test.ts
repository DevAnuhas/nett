/** Parity (docs/mcp-server.md §4), on apps/mcp's xmcp build: OAuth sessions and the Auth key set. */
import { afterAll, beforeAll, describe } from 'vitest';
import { describeKeySetParity } from '../../../../packages/mcp/test/parity/keyset.ts';
import { describeSessionParity } from '../../../../packages/mcp/test/parity/sessions.ts';
import { builtApp } from '../built-app.ts';

describe('apps/mcp', () => {
  const app = builtApp();
  beforeAll(app.start);
  afterAll(app.stop);
  describeSessionParity(app.host);
  describeKeySetParity(app.host);
});
