/** Parity (docs/mcp-server.md §4), on the Supabase function: the tool-call path and the journeys. */
import { describeCallParity } from '../parity/calls.ts';
import { SUPABASE_FUNCTION } from '../parity/host.ts';
import { describeJourneyParity } from '../parity/journeys.ts';

describeCallParity(SUPABASE_FUNCTION);
describeJourneyParity(SUPABASE_FUNCTION);
