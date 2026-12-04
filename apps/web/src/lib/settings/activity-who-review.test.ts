/**
 * Review of PR #67 (Start over the same on web and iPhone): who the web's activity log names for
 * rows the iPhone app's calls write. An app reset writes three rows as the app's actor (a `web`
 * sign-in labelled 'Nett for iPhone', packages/app-api auth.ts): `app.reset_workspace` around the
 * use-case, and the use-case's own `workspace.reset` inside it. Both are the person on the iPhone;
 * deciding by the `app.` prefix alone names the second "You, on the web". Pure.
 */
import { describe, expect, it } from 'vitest';
import { activityRow } from './activity-row';

/** The app API's actor as the audit log stores it (actor_type web, actor_label the app's). */
const IPHONE = { actorType: 'web', actorLabel: 'Nett for iPhone' } as const;

describe('review: who made the rows an iPhone call writes', () => {
  it('names the iPhone for every row of an app reset, the use-case’s own row included', () => {
    expect(
      ['app.reset_workspace', 'workspace.reset'].map(
        (action) => activityRow({ action, outcome: 'ok', ...IPHONE }).who,
      ),
    ).toStrictEqual(['You, on the iPhone', 'You, on the iPhone']);
  });

  it('still names the web for the web’s own reset rows', () => {
    expect(
      ['web.start_over', 'workspace.reset'].map(
        (action) => activityRow({ action, outcome: 'ok', actorType: 'web', actorLabel: null }).who,
      ),
    ).toStrictEqual(['You, on the web', 'You, on the web']);
  });
});
