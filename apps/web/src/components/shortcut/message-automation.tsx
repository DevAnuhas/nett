import type { ReactNode } from 'react';
import { AutomationSketch } from './automation-sketch';
import type { SketchStep } from './automation-sketch';

/** Step 2: the Message automation in four short lines, each beside a drawing of its screen. */
const STEPS: readonly { key: string; sketch: SketchStep; text: ReactNode }[] = [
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
        Choose <strong>Message</strong>. Leave the sender and the text empty.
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
        Choose <strong>nett</strong>. That is the whole automation.
      </>
    ),
  },
];

export function MessageAutomation() {
  return (
    <>
      <ol className="flex flex-col gap-3">
        {STEPS.map((step) => (
          <li key={step.key} className="flex items-center gap-3">
            <AutomationSketch step={step.sketch} />
            <p>{step.text}</p>
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted-foreground">
        The shortcut stops on one-time codes and only sends texts that look like a bank alert. nett keeps only
        real alerts and never stores anything else.
      </p>
    </>
  );
}
