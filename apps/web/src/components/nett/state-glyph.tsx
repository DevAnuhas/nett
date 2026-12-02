import { cn } from '@/lib/utils';

export type GlyphKind = 'verified' | 'estimated' | 'unverified' | 'brand';

interface StateGlyphProps {
  kind: GlyphKind;
  /** Pixel size of the square glyph. */
  size?: number;
  className?: string;
}

/**
 * The brand mark doubles as the system's state language:
 * '=' in a mint disc means verified to the cent; '≈' in a dashed ring means estimated.
 * Decorative: the adjacent text always says the same thing in words.
 */
export function StateGlyph({ kind, size = 14, className }: StateGlyphProps) {
  if (kind === 'verified' || kind === 'brand') {
    return (
      <svg
        aria-hidden="true"
        className={cn('shrink-0', className)}
        width={size}
        height={size}
        viewBox="0 0 64 64"
      >
        <circle cx="32" cy="32" r="30" fill="var(--mint)" />
        <rect x="18" y="23" width="28" height="5.5" rx="2.75" fill="var(--mint-foreground)" />
        <rect x="18" y="35.5" width="28" height="5.5" rx="2.75" fill="var(--mint-foreground)" />
      </svg>
    );
  }
  if (kind === 'estimated') {
    return (
      <svg
        aria-hidden="true"
        className={cn('shrink-0', className)}
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        stroke="currentColor"
      >
        <circle cx="32" cy="32" r="28" strokeWidth="4" strokeDasharray="7 6" />
        <path
          d="M19 27c4-4 9-4 13 0s9 4 13 0M19 39c4-4 9-4 13 0s9 4 13 0"
          strokeWidth="5"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={cn('shrink-0', className)}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
    >
      <circle cx="32" cy="32" r="28" strokeWidth="4" />
      <path d="M21 32h22" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}
