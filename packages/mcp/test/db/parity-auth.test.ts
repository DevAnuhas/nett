/** Parity (docs/mcp-server.md §4), on the Supabase function: metadata, CORS, PAT and OAuth tokens. */
import { describeAuthParity } from '../parity/auth.ts';
import { SUPABASE_FUNCTION } from '../parity/host.ts';

describeAuthParity(SUPABASE_FUNCTION);
