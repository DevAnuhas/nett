/** Parity (docs/mcp-server.md §4), on the Supabase function: the edges of a request. */
import { SUPABASE_FUNCTION } from '../parity/host.ts';
import { describeLimitParity } from '../parity/limits.ts';

describeLimitParity(SUPABASE_FUNCTION);
