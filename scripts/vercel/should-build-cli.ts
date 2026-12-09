/**
 * The Ignored Build Step's entry (docs/site.md): always runs the check. A file that ran only under
 * `import.meta.main` would do nothing on a Node that strips types but lacks it (23.6 to 24.1), exit
 * 0, and Vercel would read that as "skip".
 */
import { cli } from './should-build.ts';

cli();
