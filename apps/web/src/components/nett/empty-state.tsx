import type { ReactNode } from 'react';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { cn } from '@/lib/utils';
import { StateGlyph } from './state-glyph';

interface EmptyStateProps {
  title: string;
  children?: ReactNode;
  /** Buttons or links that move the user forward. */
  actions?: ReactNode;
  /** 'done' = nothing left to do (verified mark); 'calm' = nothing here yet. */
  tone?: 'calm' | 'done';
  className?: string;
}

/** Empty screens say what will appear here and what to do next. Left-aligned, like the rest of nett. */
export function EmptyState({ title, children, actions, tone = 'calm', className }: EmptyStateProps) {
  return (
    <Empty
      className={cn(
        'items-start rounded-lg border border-dashed border-border-strong p-6 text-left',
        className,
      )}
    >
      <EmptyHeader className="max-w-prose items-start">
        <EmptyMedia className="mb-1 text-subtle">
          <StateGlyph kind={tone === 'done' ? 'verified' : 'unverified'} size={28} />
        </EmptyMedia>
        <EmptyTitle className="text-lg font-semibold">{title}</EmptyTitle>
        {children === undefined ? null : (
          <EmptyDescription className="text-base text-muted-foreground">{children}</EmptyDescription>
        )}
      </EmptyHeader>
      {actions === undefined ? null : (
        <EmptyContent className="max-w-none flex-row flex-wrap items-start">{actions}</EmptyContent>
      )}
    </Empty>
  );
}
