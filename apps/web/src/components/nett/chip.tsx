import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { StateGlyph } from './state-glyph';

export type ChipKind = 'verified' | 'estimated' | 'unverified' | 'attention' | 'neutral';

interface ChipProps {
  kind?: ChipKind;
  children: ReactNode;
  className?: string;
}

/** Status label on the shadcn Badge. Verified carries the '=' mark, estimated the dashed '≈'. */
export function Chip({ kind = 'neutral', children, className }: ChipProps) {
  const glyph = kind === 'verified' || kind === 'estimated' || kind === 'unverified' ? kind : null;
  return (
    <Badge variant={kind} className={className}>
      {glyph === null ? null : <StateGlyph kind={glyph} size={14} />}
      {children}
    </Badge>
  );
}
