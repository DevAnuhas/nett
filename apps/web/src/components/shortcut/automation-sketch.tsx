import type { ReactNode } from 'react';
import { SHORTCUT_NAME } from '@/lib/shortcut/file';

/**
 * Small drawings of the Shortcuts screens step 2 happens on (drawn here, not Apple screenshots).
 * The one thing to tap or turn on is filled mint. Decoration: the words carry the steps.
 *
 * iOS 27: the shortcut carries its Message trigger, so turning it on is library, ›, switches,
 * lock, back. iOS 26: the Message automation made in the Automation tab.
 */
export type SketchStep =
  | 'library'
  | 'trigger'
  | 'switches'
  | 'locked'
  | 'back'
  | 'automation'
  | 'message'
  | 'immediately'
  | 'nett';

const BAR = 'fill-border';
const LABEL = 'fill-muted-foreground';
const PICK = 'fill-mint';
const ON_PICK = 'fill-mint-foreground';

/** A switch at (x, y): on is mint with the knob right, off is grey with the knob left. */
function toggle({ x, y, on }: { x: number; y: number; on: boolean }): ReactNode {
  return (
    <>
      <rect x={x} y={y} width="16" height="9" rx="4.5" className={on ? PICK : BAR} />
      <circle cx={on ? x + 11.5 : x + 4.5} cy={y + 4.5} r="3.4" className="fill-card" />
    </>
  );
}

/** A speech bubble at (x, y): the Message trigger's icon. */
function bubble({ x, y, className }: { x: number; y: number; className: string }): ReactNode {
  return (
    <path
      d={`M${x + 2} ${y}h7a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-4l-3 2v-2a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z`}
      className={className}
    />
  );
}

const SHAPES: Record<SketchStep, ReactNode> = {
  // Library: its title and the shortcuts as tiles, Nett picked.
  library: (
    <>
      <rect x="8" y="7" width="24" height="4.5" rx="2.25" className={LABEL} />
      <rect x="7" y="15" width="27" height="16" rx="4" className={BAR} />
      <rect x="38" y="15" width="27" height="16" rx="4" className={PICK} />
      <text x="51.5" y="26" textAnchor="middle" className="fill-mint-foreground text-[8px] font-semibold">
        {SHORTCUT_NAME}
      </text>
      <rect x="7" y="35" width="27" height="14" rx="4" className={BAR} />
      <rect x="38" y="35" width="27" height="14" rx="4" className={BAR} />
    </>
  ),
  // The editor's first line, the Message trigger, with the › at its end picked.
  trigger: (
    <>
      <rect x="6" y="9" width="60" height="17" rx="4" className="fill-muted" />
      {bubble({ x: 10, y: 13.5, className: LABEL })}
      <rect x="25" y="13" width="26" height="3.5" rx="1.75" className={LABEL} />
      <rect x="25" y="19" width="18" height="3.5" rx="1.75" className={BAR} />
      <circle cx="58.5" cy="17.5" r="5.5" className={PICK} />
      <path
        d="M57.3 15.2l2.4 2.3-2.4 2.3"
        fill="none"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-mint-foreground"
      />
      <rect x="6" y="31" width="60" height="9" rx="3" className={BAR} />
      <rect x="6" y="44" width="44" height="7" rx="3" className={BAR} />
    </>
  ),
  // Automation on, Confirm Before Run off.
  switches: (
    <>
      <rect x="8" y="13" width="26" height="4" rx="2" className={LABEL} />
      {toggle({ x: 48, y: 10.5, on: true })}
      <rect x="8" y="22.5" width="56" height="0.8" className={BAR} />
      <rect x="8" y="30" width="32" height="4" rx="2" className={LABEL} />
      {toggle({ x: 48, y: 27.5, on: false })}
      <rect x="8" y="41" width="40" height="4" rx="2" className={BAR} />
    </>
  ),
  // ⓘ › Privacy: Allow Running When Locked on.
  locked: (
    <>
      <rect x="21" y="9" width="11" height="9" rx="2" className={LABEL} />
      <path
        d="M23.5 9v-2.2a3 3 0 0 1 6 0V9"
        fill="none"
        strokeWidth="1.4"
        className="stroke-muted-foreground"
      />
      <rect x="8" y="27" width="34" height="4" rx="2" className={LABEL} />
      {toggle({ x: 48, y: 24.5, on: true })}
      <rect x="8" y="38" width="56" height="0.8" className={BAR} />
      <rect x="8" y="44" width="28" height="4" rx="2" className={BAR} />
    </>
  ),
  // Back to the library: the ‹ at the top left picked, the trigger line below.
  back: (
    <>
      <circle cx="13" cy="12" r="5.5" className={PICK} />
      <path
        d="M14.2 9.7l-2.4 2.3 2.4 2.3"
        fill="none"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-mint-foreground"
      />
      <rect x="24" y="10" width="20" height="4" rx="2" className={LABEL} />
      <rect x="6" y="24" width="60" height="12" rx="4" className="fill-muted" />
      {bubble({ x: 10, y: 26.5, className: LABEL })}
      <rect x="25" y="28.5" width="30" height="3.5" rx="1.75" className={BAR} />
      <rect x="6" y="41" width="60" height="8" rx="3" className={BAR} />
    </>
  ),
  // iOS 26. The Automation tab: its title, an empty list, and the + button.
  automation: (
    <>
      <rect x="8" y="9" width="30" height="5" rx="2.5" className={LABEL} />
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
  // iOS 26. The trigger list with Message picked.
  message: (
    <>
      <rect x="8" y="7" width="56" height="9" rx="3" className={BAR} />
      <rect x="6" y="20" width="60" height="13" rx="4" className={PICK} />
      {bubble({ x: 10, y: 23.5, className: ON_PICK })}
      <rect x="27" y="25" width="26" height="3.5" rx="1.75" className={ON_PICK} />
      <rect x="8" y="38" width="56" height="9" rx="3" className={BAR} />
    </>
  ),
  // iOS 26. Run Immediately chosen, Next at the top.
  immediately: (
    <>
      <rect x="46" y="7" width="18" height="7" rx="3.5" className={PICK} />
      <rect x="8" y="8.5" width="22" height="4" rx="2" className={LABEL} />
      <circle cx="13" cy="27" r="4.5" className={PICK} />
      <circle cx="13" cy="27" r="1.8" className={ON_PICK} />
      <rect x="22" y="25" width="34" height="4" rx="2" className={LABEL} />
      <circle cx="13" cy="41" r="4" strokeWidth="1.2" className="fill-card stroke-border-strong" />
      <rect x="22" y="39" width="28" height="4" rx="2" className={BAR} />
    </>
  ),
  // iOS 26. The shortcut list with Nett picked.
  nett: (
    <>
      <rect x="7" y="9" width="27" height="38" rx="6" className={BAR} />
      <rect x="38" y="9" width="27" height="38" rx="6" className={PICK} />
      <text x="51.5" y="32" textAnchor="middle" className="fill-mint-foreground text-[9px] font-semibold">
        {SHORTCUT_NAME}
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
