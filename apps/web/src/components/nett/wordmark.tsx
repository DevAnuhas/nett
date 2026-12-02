import { cn } from '@/lib/utils';
import { StateGlyph } from './state-glyph';

interface WordmarkProps {
  className?: string;
  /** Height of the mark in px; the word scales with it. */
  size?: 'sm' | 'md' | 'lg';
}

const SIZES = {
  sm: { mark: 22, text: 'text-[1.25rem]' },
  md: { mark: 26, text: 'text-[1.5rem]' },
  lg: { mark: 40, text: 'text-[2.25rem]' },
} as const;

/** Lowercase "nett" with the mark. The visible word is the accessible name. */
export function Wordmark({ className, size = 'md' }: WordmarkProps) {
  const s = SIZES[size];
  return (
    <span className={cn('inline-flex items-center gap-2 text-foreground', className)}>
      <StateGlyph kind="brand" size={s.mark} />
      <span className={cn(s.text, 'leading-none font-bold tracking-[-0.04em]')}>nett</span>
    </span>
  );
}
