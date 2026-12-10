/**
 * The parity build's middleware: the app's own mount (src/mount.ts) in front of the handler each
 * parity test registers, instead of the one built from the environment (src/middleware.ts).
 */
import { nettMcpMiddleware } from '../../../src/mount.ts';
import { parityHandler } from '../../parity-registry.ts';

export default nettMcpMiddleware(parityHandler);
