/**
 * xmcp loads this module once per instance, at cold start: the environment is validated here, and
 * every request then goes to createNettMcpHandler (src/mount.ts).
 */
import { mcpEnv } from './env.ts';
import { productionHandler } from './handler.ts';
import { nettMcpMiddleware } from './mount.ts';

export default nettMcpMiddleware(productionHandler(mcpEnv()));
