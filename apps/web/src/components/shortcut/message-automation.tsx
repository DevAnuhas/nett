import type { ReactNode } from 'react';
import { AutomationSketch } from './automation-sketch';
import type { SketchStep } from './automation-sketch';
import { Disclosure } from './disclosure';
import { SHORTCUT_NAME } from '@/lib/shortcut/file';

interface Step {
  key: string;
  sketch: SketchStep;
  text: ReactNode;
}

/**
 * iOS 27: the shortcut carries its own Message trigger, which arrives switched off (Automation off,
 * Confirm Before Run on). Turning it on, one screen per line.
 */
const IOS_27: readonly Step[] = [
  {
    key: 'library',
    sketch: 'library',
    text: (
      <>
        Open <strong>Shortcuts</strong>, tap <strong>Library</strong>, then <strong>{SHORTCUT_NAME}</strong>.
      </>
    ),
  },
  {
    key: 'trigger',
    sketch: 'trigger',
    text: (
      <>
        Tap <strong>Edit</strong>, then the small <strong>›</strong> at the end of the first line, “When I
        receive a message where” (not the ×).
      </>
    ),
  },
  {
    key: 'switches',
    sketch: 'switches',
    text: (
      <>
        Turn <strong>Automation</strong> on and <strong>Confirm Before Run</strong> off.
      </>
    ),
  },
  {
    key: 'locked',
    sketch: 'locked',
    text: (
      <>
        So it runs while your iPhone is locked: tap <strong>ⓘ</strong>, then <strong>Privacy</strong>, and
        turn on <strong>Allow Running When Locked</strong>.
      </>
    ),
  },
  {
    key: 'back',
    sketch: 'back',
    text: <>Tap back.</>,
  },
];

/** iOS 26 has no trigger inside a shortcut: a Message automation in the Automation tab runs Nett. */
const IOS_26: readonly Step[] = [
  {
    key: 'automation',
    sketch: 'automation',
    text: (
      <>
        In <strong>Shortcuts</strong>, open <strong>Automation</strong> and tap <strong>+</strong>.
      </>
    ),
  },
  {
    key: 'message',
    sketch: 'message',
    text: (
      <>
        Choose <strong>Message</strong>, and type one space in <strong>Message Contains</strong>.
      </>
    ),
  },
  {
    key: 'immediately',
    sketch: 'immediately',
    text: (
      <>
        Pick <strong>Run Immediately</strong>, then tap <strong>Next</strong>.
      </>
    ),
  },
  {
    key: 'nett',
    sketch: 'nett',
    text: (
      <>
        Choose <strong>{SHORTCUT_NAME}</strong>. That is the whole automation.
      </>
    ),
  },
];

/** One line per screen, each beside its drawing. */
function stepList(steps: readonly Step[]): ReactNode {
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((step) => (
        <li key={step.key} className="flex items-center gap-3">
          <AutomationSketch step={step.sketch} />
          <p>{step.text}</p>
        </li>
      ))}
    </ol>
  );
}

/** Step 2: turn on the trigger the shortcut carries (iOS 27), or make the automation (iOS 26). */
export function MessageAutomation() {
  return (
    <>
      {stepList(IOS_27)}
      <p className="text-sm text-muted-foreground">
        The shortcut stops on one-time codes and only sends texts that look like a bank alert. Nett keeps only
        real alerts and never stores anything else.
      </p>
      <Disclosure label="On iOS 26?">{stepList(IOS_26)}</Disclosure>
    </>
  );
}
