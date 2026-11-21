/** Who is looking, and what "today" is for them. Resolved once per request. */
import 'server-only';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { cache } from 'react';
import { access, NettError, withUser } from '@nett/server';
import type { Actor } from '@nett/server';
import { uiFixturesEnabled } from '@/env';
import { todayInZone } from '@/lib/format/dates';
import { getSql } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { requireUser, webActor } from '@/lib/server/session';
import { FIXTURE_COOKIE, parseScenario } from './scenario';
import type { FixtureScenario } from './scenario';

/** Owner time zone when the profile cannot be read (docs/bank-formats.md default). */
export const DEFAULT_TIME_ZONE = 'Asia/Colombo';

export type Viewer =
  | { kind: 'user'; actor: Actor; email: string | null; timeZone: string; now: Date; today: string }
  | { kind: 'fixture'; scenario: FixtureScenario; email: string; timeZone: string; now: Date; today: string };

async function profileTimeZone(actor: Actor, now: Date): Promise<string> {
  try {
    const profile = await withUser(getSql(), actor, async (ctx) => access.getProfile(ctx), {
      readOnly: true,
      now,
    });
    return profile.timeZone;
  } catch (error) {
    if (!(error instanceof NettError && error.code === 'not_implemented')) {
      logServerError('viewer.profile', error);
    }
    return DEFAULT_TIME_ZONE;
  }
}

export const getViewer = cache(async (): Promise<Viewer> => {
  // Request-time from here on. This must come before any env read: during prerendering it
  // postpones the render, whereas createSupabaseServer() validates env before touching cookies.
  await connection();
  if (uiFixturesEnabled()) {
    const [jar, fixtures] = await Promise.all([cookies(), import('@/dev/fixtures')]);
    return {
      kind: 'fixture',
      scenario: parseScenario(jar.get(FIXTURE_COOKIE)?.value),
      email: 'you@example.com',
      timeZone: fixtures.FIXTURE_TIME_ZONE,
      now: new Date(fixtures.FIXTURE_NOW),
      today: fixtures.FIXTURE_TODAY,
    };
  }
  const user = await requireUser();
  const actor = webActor(user);
  const now = new Date();
  const timeZone = await profileTimeZone(actor, now);
  return { kind: 'user', actor, email: user.email, timeZone, now, today: todayInZone(now, timeZone) };
});
