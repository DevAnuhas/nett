/** Parity (docs/mcp-server.md §4), on apps/mcp's xmcp build: the tool-call path and the journeys. */
import { afterAll, beforeAll, describe } from 'vitest';
import { describeCallParity } from '../../../../packages/mcp/test/parity/calls.ts';
import { describeJourneyParity } from '../../../../packages/mcp/test/parity/journeys.ts';
import { builtApp } from '../built-app.ts';

describe('apps/mcp', () => {
  const app = builtApp();
  beforeAll(app.start);
  afterAll(app.stop);
  describeCallParity(app.host);
  describeJourneyParity(app.host);
});
