import { CopyField } from '@/components/settings/copy-field';
import { GuideStep } from './guide-step';

interface AutomationStepsProps {
  /** Display names of the banks the alert pattern covers. */
  banks: readonly string[];
  alertPattern: string;
  /** Step 4's Replace Text: the banks' do-not-share footers and invisible characters. */
  cleanupPattern: string;
  /** Step 4's Match Text: anything code-like left after the clean-up. */
  codePattern: string;
  ingestUrl: string;
  /** The device token, when it was created on this page (shown once). */
  token: string | null;
}

const LIST = 'flex list-disc flex-col gap-2 pl-5 marker:text-subtle';

/** Steps 2 to 5 of building the shortcut by hand, in the words the Shortcuts app uses. */
export function AutomationSteps(props: AutomationStepsProps) {
  const { banks, alertPattern, cleanupPattern, codePattern, ingestUrl, token } = props;
  return (
    <>
      <GuideStep n={2} id="manual-automation" title="Create the automation">
        <ul className={LIST}>
          <li>
            Open <strong>Shortcuts</strong>, tap <strong>Automation</strong>, then{' '}
            <strong>New Automation</strong>.
          </li>
          <li>
            Choose <strong>Message</strong>. Leave <strong>Sender</strong> and{' '}
            <strong>Message Contains</strong> empty: the next step picks the bank alerts.
          </li>
          <li>
            Choose <strong>Run Immediately</strong>, turn off <strong>Notify When Run</strong>, tap{' '}
            <strong>Next</strong>, then <strong>New Blank Automation</strong>.
          </li>
        </ul>
      </GuideStep>
      <GuideStep n={3} id="manual-alerts" title="Only bank alerts">
        <ul className={LIST}>
          <li>
            Add <strong>Match Text</strong> and paste this pattern. It covers {banks.join(' and ')} alerts.
          </li>
        </ul>
        <CopyField
          id="alert-pattern"
          label="Bank alert pattern"
          value={alertPattern}
          copyLabel="Copy bank alert pattern"
        />
        <ul className={LIST}>
          <li>
            Tap its text, choose <strong>Shortcut Input</strong>, tap that again and pick{' '}
            <strong>Content</strong>.
          </li>
          <li>
            Add <strong>If</strong>: <strong>Matches</strong> <strong>does not have any value</strong>. Inside
            it, add <strong>Stop This Shortcut</strong>.
          </li>
        </ul>
        <p className="text-sm text-muted-foreground">
          Personal messages stop here, so they never leave your phone.
        </p>
      </GuideStep>
      <GuideStep n={4} id="manual-otp" title="Never one-time codes">
        <ul className={LIST}>
          <li>
            Add <strong>Replace Text</strong> on <strong>Shortcut Input</strong> › <strong>Content</strong>.
            Paste this pattern in <strong>Find</strong>, type one space in <strong>Replace With</strong>, and
            turn on <strong>Regular Expression</strong>.
          </li>
        </ul>
        <CopyField
          id="cleanup-pattern"
          label="Clean-up pattern"
          value={cleanupPattern}
          copyLabel="Copy clean-up pattern"
        />
        <ul className={LIST}>
          <li>
            Add another <strong>Match Text</strong> with this pattern, on <strong>Updated Text</strong>.
          </li>
        </ul>
        <CopyField id="code-pattern" label="Code pattern" value={codePattern} copyLabel="Copy code pattern" />
        <ul className={LIST}>
          <li>
            Add <strong>If</strong>: <strong>Matches</strong> <strong>has any value</strong>, with{' '}
            <strong>Stop This Shortcut</strong> inside.
          </li>
        </ul>
        <p className="text-sm text-muted-foreground">
          The clean-up removes the banks’ “do not share your OTP” footers first, so real alerts still get
          through. Codes never leave your phone; nett drops them on arrival too.
        </p>
      </GuideStep>
      <GuideStep n={5} id="manual-send" title="Send it to nett">
        <ul className={LIST}>
          <li>
            Add <strong>Format Date</strong>: <strong>Current Date</strong>, format <strong>ISO 8601</strong>,
            with <strong>Include ISO 8601 Time</strong> on.
          </li>
          <li>
            Add <strong>Get Contents of URL</strong> with this URL, then tap <strong>Show More</strong>.
          </li>
        </ul>
        <CopyField id="ingest-url" label="URL" value={ingestUrl} copyLabel="Copy URL" />
        <ul className={LIST}>
          <li>
            Method <strong>POST</strong>. Add a header named <strong>Authorization</strong>
            {token === null ? (
              <>
                {' '}
                whose value is <strong>Bearer</strong>, a space, then this iPhone’s device token.
              </>
            ) : (
              ' with this value:'
            )}
          </li>
        </ul>
        {token === null ? null : (
          <CopyField
            id="auth-header"
            label="Authorization header"
            value={`Bearer ${token}`}
            copyLabel="Copy header"
            secret
          />
        )}
        <ul className={LIST}>
          <li>
            <strong>Request Body</strong>: <strong>JSON</strong>, with three <strong>Text</strong> fields:
          </li>
        </ul>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg border bg-card p-4 text-sm">
          <dt className="font-semibold">text</dt>
          <dd>Shortcut Input › Content</dd>
          <dt className="font-semibold">sender</dt>
          <dd>Shortcut Input › Sender</dd>
          <dt className="font-semibold">received_at</dt>
          <dd>Formatted Date</dd>
        </dl>
        <p className="text-sm text-muted-foreground">
          Tap <strong>Done</strong>. The token can only send SMS: it can never read your ledger.
        </p>
      </GuideStep>
    </>
  );
}
