import { DesignSection } from './design-section';

const RADII = [
  ['xs', 'rounded-xs', '6 px'],
  ['sm', 'rounded-sm', '8 px'],
  ['md', 'rounded-md', '10 px buttons, inputs'],
  ['lg', 'rounded-lg', '14 px cards, lists'],
  ['3xl', 'rounded-3xl', '28 px sheets'],
] as const;

const SPACE = [4, 8, 12, 16, 24, 32, 40, 56] as const;

const SPACE_STYLE: Record<(typeof SPACE)[number], { height: string }> = {
  4: { height: '4px' },
  8: { height: '8px' },
  12: { height: '12px' },
  16: { height: '16px' },
  24: { height: '24px' },
  32: { height: '32px' },
  40: { height: '40px' },
  56: { height: '56px' },
};

const MOTION = [
  ['fast', '120 ms', 'press, hover, colour'],
  ['base', '200 ms', 'toasts, chips, small reveals'],
  ['slow', '320 ms', 'sheets, progress'],
] as const;

export function ShapeSection() {
  return (
    <DesignSection
      id="shape"
      title="Space, shape, depth, motion"
      note="A 4 px grid. Radius grows with size. Flat by default: only things that float above the page cast a shadow. Motion is quick and stops entirely with reduced motion."
    >
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex flex-wrap items-end gap-4">
          {RADII.map(([name, className, note]) => (
            <div key={name} className="flex flex-col gap-2">
              <span className={`size-16 border border-border-strong bg-card ${className}`} />
              <span className="text-xs text-subtle">
                {name}, {note}
              </span>
            </div>
          ))}
        </div>
        <div className="flex items-end gap-3">
          {SPACE.map((px) => (
            <div key={px} className="flex flex-col items-center gap-2">
              <span className="w-3 rounded-xs bg-mint" style={SPACE_STYLE[px]} />
              <span className="nett-amount text-xs text-subtle">{px}</span>
            </div>
          ))}
        </div>
        <div className="flex gap-4">
          <div className="flex h-20 flex-1 items-center justify-center rounded-lg border bg-card text-sm text-muted-foreground">
            flat + hairline
          </div>
          <div className="flex h-20 flex-1 items-center justify-center rounded-lg bg-card text-sm text-muted-foreground shadow-lg">
            floating
          </div>
        </div>
        <dl className="grid grid-cols-[auto_auto_1fr] gap-x-4 gap-y-2 text-sm">
          {MOTION.map(([name, ms, use]) => (
            <div key={name} className="contents">
              <dt className="font-medium">{name}</dt>
              <dd className="nett-amount text-muted-foreground">{ms}</dd>
              <dd className="text-subtle">{use}</dd>
            </div>
          ))}
        </dl>
      </div>
    </DesignSection>
  );
}
