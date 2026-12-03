/**
 * The post-deploy run (.github/workflows/e2e-production.yml, D-037) hands the journeys every E2E_*
 * setting they read. A setting the workflow leaves out silently takes its local default: without
 * E2E_EMAIL_CODES, J11 reads codes as off even after the owner sets the repo variable that
 * docs/email.md asks for (D-046), and its code flow never runs.
 */
import { describe, expect, it } from 'vitest';
import {
  PRODUCTION_WORKFLOW,
  journeySettings,
  missingSettings,
  repoText,
  settingsPassedIn,
  settingsReadIn,
} from '../../../../scripts/ci/e2e-settings.ts';

describe('the production journeys workflow', () => {
  it('passes every E2E setting the journeys read, except those derived from another', async () => {
    const [read, workflow] = await Promise.all([journeySettings(), repoText(PRODUCTION_WORKFLOW)]);
    expect(read).toContain('E2E_EMAIL_CODES');
    expect(missingSettings(read, settingsPassedIn(workflow))).toStrictEqual([]);
  });

  it('takes E2E_EMAIL_CODES from the repo variable docs/email.md asks the owner to set', async () => {
    const [workflow, email] = await Promise.all([repoText(PRODUCTION_WORKFLOW), repoText('docs/email.md')]);
    expect(email).toContain('`E2E_EMAIL_CODES=on` as a GitHub repo variable');
    expect(workflow).toMatch(/^\s+E2E_EMAIL_CODES: \$\{\{ vars\.E2E_EMAIL_CODES \}\}$/mu);
  });

  it('finds settings read either way, and reports a gap unless derived', () => {
    const read = settingsReadIn([
      "process.env.E2E_A === 'on'; required('E2E_B'); process.env.E2E_FUNCTIONS_URL",
    ]);
    expect(read).toStrictEqual(['E2E_A', 'E2E_B', 'E2E_FUNCTIONS_URL']);
    expect(missingSettings(read, settingsPassedIn('    env:\n      E2E_B: x\n'))).toStrictEqual(['E2E_A']);
  });
});
