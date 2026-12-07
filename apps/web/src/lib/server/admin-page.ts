import 'server-only';
import { withUser, withinDeadline } from '@nett/server';
import { signInSessionIsActive } from '@nett/server/system.ts';
import type { SignInClaims } from '@nett/server/platform/sign-in-claims.ts';
import { getReadSql, keepAlive, READ_ACQUIRE_TIMEOUT_MS } from './db';
import { webActor } from './session';

export async function adminPageAllowed(claims: SignInClaims | null): Promise<boolean> {
  if (claims?.ok !== true || claims.sessionId === undefined) return false;
  const { userId, sessionId, email } = claims;
  const active = await withinDeadline(
    async (signal) => keepAlive(signInSessionIsActive(getReadSql(), { userId, sessionId }, { signal })),
    READ_ACQUIRE_TIMEOUT_MS,
  ).catch(() => false);
  if (!active) return false;
  return keepAlive(
    withUser(
      getReadSql(),
      webActor({ userId, sessionId, email }),
      async ({ tx }) => {
        const [row] = await tx<{ allowed: boolean }[]>`select nett.is_admin() as allowed`;
        return row?.allowed === true;
      },
      { readOnly: true, acquireTimeoutMs: READ_ACQUIRE_TIMEOUT_MS },
    ),
  ).catch(() => false);
}
