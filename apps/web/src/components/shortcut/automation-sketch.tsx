import type { ReactNode } from 'react';

/**
 * Small drawings of the Shortcuts screens the Message automation is made on (drawn here, not
 * Apple screenshots). The one thing to tap is filled mint. Decoration: the words carry the steps.
 */
export type SketchStep = 'automation' | 'message' | 'immediately' | 'nett';

const BAR = 'fill-border';
const PICK = 'fill-mint';
const ON_PICK = 'fill-mint-foreground';

const SHAPES: Record<SketchStep, ReactNode> = {
  // The Automation tab: its title, an empty list, and the + button.
  automation: (
    <>
      <rect x="8" y="9" width="30" height="5" rx="2.5" className="fill-muted-foreground" />
      <circle cx="58" cy="11.5" r="7" className={PICK} />
      <path
        d="M58 8v7M54.5 11.5h7"
        strokeWidth="1.6"
        strokeLinecap="round"
        className="stroke-mint-foreground"
      />
      <rect x="8" y="24" width="56" height="8" rx="3" className={BAR} />
      <rect x="8" y="36" width="40" height="8" rx="3" className={BAR} />
    </>
  ),
  // The trigger list with Message picked.
  message: (
    <>
      <rect x="8" y="7" width="56" height="9" rx="3" className={BAR} />
      <rect x="6" y="20" width="60" height="13" rx="4" className={PICK} />
      <path
        d="M12 23.5h9a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-5l-3 2v-2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z"
        className={ON_PICK}
      />
      <rect x="27" y="25" width="26" height="3.5" rx="1.75" className={ON_PICK} />
      <rect x="8" y="38" width="56" height="9" rx="3" className={BAR} />
    </>
  ),
  // Run Immediately chosen, Next at the top.
  immediately: (
    <>
      <rect x="46" y="7" width="18" height="7" rx="3.5" className={PICK} />
      <rect x="8" y="8.5" width="22" height="4" rx="2" className="fill-muted-foreground" />
      <circle cx="13" cy="27" r="4.5" className={PICK} />
      <circle cx="13" cy="27" r="1.8" className={ON_PICK} />
      <rect x="22" y="25" width="34" height="4" rx="2" className="fill-muted-foreground" />
      <circle cx="13" cy="41" r="4" strokeWidth="1.2" className="fill-card stroke-border-strong" />
      <rect x="22" y="39" width="28" height="4" rx="2" className={BAR} />
    </>
  ),
  // The shortcut list with nett picked.
  nett: (
    <>
      <rect x="7" y="9" width="27" height="38" rx="6" className={BAR} />
      <rect x="38" y="9" width="27" height="38" rx="6" className={PICK} />
      <text x="51.5" y="32" textAnchor="middle" className="fill-mint-foreground text-[9px] font-semibold">
        nett
      </text>
    </>
  ),
};

export function AutomationSketch({ step }: { step: SketchStep }) {
  return (
    <svg viewBox="0 0 72 56" aria-hidden="true" focusable="false" className="h-14 w-[4.5rem] shrink-0">
      <rect x="0.5" y="0.5" width="71" height="55" rx="9" className="fill-card stroke-border-strong" />
      {SHAPES[step]}
    </svg>
  );
}
