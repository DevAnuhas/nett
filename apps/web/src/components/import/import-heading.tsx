import type { ReactNode } from 'react';
import type { GlyphKind } from '@/components/nett/state-glyph';
import { MoneyProse } from '@/components/nett/money-prose';
import { StateGlyph } from '@/components/nett/state-glyph';
import { cn } from '@/lib/utils';

interface ImportHeadingProps {
  glyph: GlyphKind;
  title: string;
  attention?: boolean;
  children?: ReactNode;
}

export function ImportHeading({ glyph, title, attention = false, children }: ImportHeadingProps) {
  return (
    <header className="flex flex-col gap-3">
      <StateGlyph kind={glyph} size={40} className={attention ? 'text-attention' : 'text-subtle'} />
      <h1 className={cn('text-3xl font-semibold tracking-tight text-balance', attention && 'text-attention')}>
        <MoneyProse text={title} />
      </h1>
      {children === undefined ? null : (
        <div className="flex flex-col gap-1 text-muted-foreground">{children}</div>
      )}
    </header>
  );
}
