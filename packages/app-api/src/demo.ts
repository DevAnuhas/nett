/**
 * "Explore the demo" in the app (D8; docs/ios/API.md "Demo"): the web's demo sign-in, on the one
 * route nobody signs in for (`POST /v1/demo/session`, a `public` route). The server mints the
 * one-time token only for the demo workspace (platform/demo-auth.ts, which checks
 * `profiles.is_demo`); the app verifies it with Auth itself, as it does a sign-in link's token, so
 * no session or refresh token passes through this API.
 *
 * Answers: 200 `{ tokenHash, type: 'magiclink' }`; 409 in the web's words when the function has no
 * demo or the account is not the demo; 503 in the same words, with Retry-After, when Auth could
 * not mint (logged). A database failure is a 500, as anywhere. It runs on its own pool
 * (DemoConfig.sql), so anonymous calls never take a connection signed-in calls need.
 */
import { APP_ACTOR_LABEL } from '@nett/server/app-actor.ts';
import type { Sql } from '@nett/server/db.ts';
import { NettError } from '@nett/server/errors.ts';
import type { AuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { DEMO_UNAVAILABLE_MESSAGE } from '@nett/core/demo-words.ts';
import { demoSignIn } from '@nett/server/platform/demo-auth.ts';
import type { DemoSignIn, DemoSignInAudit } from '@nett/server/platform/demo-auth.ts';
import { KEY_SET_RETRY_AFTER_SECONDS as AUTH_RETRY_AFTER_SECONDS } from './auth.ts';
import { AppApiError } from './errors.ts';
import { publicRoute } from './routes.ts';
import type { PublicEnv, Route } from './routes.ts';

/** The function's demo: the Auth Admin (its secret key), the demo account's email and its pool. */
export interface DemoConfig {
  authAdmin: Pick<AuthAdmin, 'mintSignIn'>;
  email: string;
  /**
   * The demo's own pool (one connection in the function), never the one signed-in calls share:
   * nobody signs in for this route, so a flood of it can only starve the demo itself.
   */
  sql: Sql;
}

/** A demo sign-in from the app, audited as the app's calls are (I-005: told apart by the label). */
const APP_DEMO_SIGN_IN: DemoSignInAudit = {
  action: 'app.demo_sign_in',
  actor: (userId) => ({ type: 'web', userId, id: 'demo-sign-in', label: APP_ACTOR_LABEL }),
};

/**
 * The shared demo sign-in with the demo's own pool, Auth Admin and email bound in: what the
 * route's PublicServices carries. An Auth failure is logged and answered as 503 with Retry-After;
 * it happens before the database is asked anything.
 */
export function boundDemoSignIn(bind: {
  demo: DemoConfig;
  /** The function's log. */
  report: (error: unknown) => void;
}): () => Promise<DemoSignIn> {
  const { demo, report } = bind;
  const admin: Pick<AuthAdmin, 'mintSignIn'> = {
    mintSignIn: async (email) => {
      try {
        return await demo.authAdmin.mintSignIn(email);
      } catch (error) {
        report(error);
        throw new AppApiError('unavailable', DEMO_UNAVAILABLE_MESSAGE, {
          retryAfter: AUTH_RETRY_AFTER_SECONDS,
        });
      }
    },
  };
  return async () => demoSignIn(demo.sql, admin, demo.email, APP_DEMO_SIGN_IN);
}

/** POST /v1/demo/session: the demo's one-time token, or the web's words for why there is none. */
async function demoSession(env: PublicEnv): Promise<DemoSignIn> {
  const signIn = env.services.demoSignIn;
  if (signIn === null) throw new AppApiError('conflict', DEMO_UNAVAILABLE_MESSAGE);
  try {
    return await signIn();
  } catch (error) {
    // Not the demo workspace (a misconfigured email, or an account Auth just created): the visitor
    // is told what the web tells them, never why.
    if (error instanceof NettError && error.code === 'permission_denied') {
      throw new AppApiError('conflict', DEMO_UNAVAILABLE_MESSAGE);
    }
    throw error;
  }
}

export const DEMO_ROUTES: readonly Route[] = [
  publicRoute({ method: 'POST', pattern: '/v1/demo/session', run: demoSession }),
];
