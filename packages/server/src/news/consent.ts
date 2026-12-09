/**
 * The signed-in person's own news consent (docs/email.md, D-176, D-188): onboarding's save step
 * and the Settings switch call recordConsent inside their own transaction (withUser), and Settings
 * reads getConsent. Both are open whatever the subscription (`news.consent`, D-173): withdrawing is
 * never paywalled.
 *
 * The database decides through nett.news_record_my_consent, as the signed-in owner (auth.uid()),
 * never an id from input: an opt-in counts only for an address Auth has confirmed (Apple, Google and
 * the email code all confirm it) and never for the demo workspace; a withdrawal is always recorded.
 * The change is synced to Resend by the hourly jobs (D-180), never from here: no vendor key or call
 * lives in the web or the app API.
 *
 * TODO(owner): wire recordConsent into onboarding.savePicture (web Server Action and
 * `POST /v1/onboarding/picture`) and the Settings switch (web and app API) in their slices.
 */
import { isConsentVersion } from '@nett/core/news.ts';
import type {
  NewsConsentSource,
  NewsConsentView,
  RecordConsentInput,
  RecordConsentOutcome,
  RecordConsentResult,
} from '../contracts-news.ts';
import { maybeOne, one, writeAuditRow } from '../db.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';

const SOURCES: ReadonlySet<NewsConsentSource> = new Set(['onboarding', 'settings']);

function checked(input: RecordConsentInput): RecordConsentInput {
  if (typeof input.optIn !== 'boolean' || !SOURCES.has(input.source)) {
    throw new NettError('invalid_input', 'Choose whether Nett may send you news.');
  }
  const version = input.consentVersion;
  if ((input.optIn || version !== null) && !isConsentVersion(version)) {
    throw new NettError('invalid_input', 'The news wording is missing its version.');
  }
  return input;
}

/** The person's consent now, through RLS: their subscriber row and its latest consent row. */
export async function getConsent(ctx: Ctx): Promise<NewsConsentView> {
  const row = maybeOne(
    await ctx.tx<
      {
        state: 'subscribed' | 'withdrawn';
        source: NewsConsentView['source'];
        consent_version: string | null;
        at: Date | null;
      }[]
    >`
      select s.state, c.source, c.consent_version, c.at
      from nett.news_subscribers s
      left join lateral (
        select source, consent_version, at from nett.news_consents
        where subscriber_id = s.id order by at desc, id desc limit 1
      ) c on true
      where s.owner_id = ${ctx.userId}`,
  );
  if (row === null) return { subscribed: false, source: null, consentVersion: null, at: null };
  return {
    subscribed: row.state === 'subscribed',
    source: row.source,
    consentVersion: row.consent_version,
    at: row.at === null ? null : row.at.toISOString(),
  };
}

/**
 * Records the person's choice in the caller's transaction, and an activity-log row when it changed
 * something (`news.consent`: the state, where, the wording's version; never an address).
 */
export async function recordConsent(ctx: Ctx, input: RecordConsentInput): Promise<RecordConsentResult> {
  const { optIn, source, consentVersion } = checked(input);
  const answer = one(
    await ctx.tx<{ outcome: RecordConsentOutcome; state: 'subscribed' | 'withdrawn' | null }[]>`
      select outcome, state from nett.news_record_my_consent(${optIn}, ${source}, ${consentVersion}, ${ctx.now})`,
  );
  if (answer.outcome === 'recorded') {
    await writeAuditRow(ctx.tx, ctx.actor, {
      action: 'news.consent',
      outcome: 'ok',
      detail: { state: answer.state, source, consentVersion },
    });
  }
  return { outcome: answer.outcome, consent: await getConsent(ctx) };
}
