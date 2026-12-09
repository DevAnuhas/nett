/** Parity (docs/mcp-server.md §4), on the Supabase function: OAuth sessions and the Auth key set. */
import { SUPABASE_FUNCTION } from '../parity/host.ts';
import { describeKeySetParity } from '../parity/keyset.ts';
import { describeSessionParity } from '../parity/sessions.ts';

describeSessionParity(SUPABASE_FUNCTION);
describeKeySetParity(SUPABASE_FUNCTION);
