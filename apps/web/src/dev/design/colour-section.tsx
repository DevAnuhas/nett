import { DesignSection } from './design-section';

const SWATCHES = [
  { name: 'background', note: 'canvas', className: 'bg-background' },
  { name: 'card', note: 'surface', className: 'bg-card' },
  { name: 'muted', note: 'sunken, hover', className: 'bg-muted' },
  { name: 'foreground', note: 'ink', className: 'bg-foreground' },
  { name: 'muted-foreground', note: 'secondary text', className: 'bg-muted-foreground' },
  { name: 'subtle', note: 'tertiary text', className: 'bg-subtle' },
  { name: 'border', note: 'hairline', className: 'bg-border' },
  { name: 'input', note: 'control edge', className: 'bg-input' },
  { name: 'mint', note: 'brand fill', className: 'bg-mint' },
  { name: 'mint-tint', note: 'verified', className: 'bg-mint-tint' },
  { name: 'positive', note: 'money in', className: 'bg-positive' },
  { name: 'attention', note: 'look at this', className: 'bg-attention' },
  { name: 'attention-tint', note: 'held', className: 'bg-attention-tint' },
  { name: 'ring', note: 'focus', className: 'bg-ring' },
] as const;

export function ColourSection() {
  return (
    <DesignSection
      id="colour"
      title="Colour"
      note="Ink and mint from the logo; neutrals carry a faint green undertone. Colour means something: green is verified or money in, ochre asks you to look. Money out stays ink."
    >
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {SWATCHES.map((s) => (
          <li key={s.name} className="flex flex-col gap-2">
            <span className={`h-14 rounded-md border ${s.className}`} />
            <span className="text-sm font-medium">{s.name}</span>
            <span className="-mt-2 text-xs text-subtle">{s.note}</span>
          </li>
        ))}
      </ul>
    </DesignSection>
  );
}
