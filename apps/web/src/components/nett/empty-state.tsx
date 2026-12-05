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
  /** One quiet line for places where the empty state is good news, not a call to act. */
  compact?: boolean;
  className?: string;
}

/** Empty screens say what will appear here and what to do next. Left-aligned, like the rest of Nett. */
export function EmptyState({
  title,
  children,
  actions,
  tone = 'calm',
  compact = false,
  className,
}: EmptyStateProps) {
  if (compact) {
    return (
      <div className={cn('flex items-start gap-3 rounded-lg border bg-card px-4 py-3.5', className)}>
        {tone === 'done' ? <StateGlyph kind="verified" size={20} className="mt-0.5" /> : null}
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">{title}.</span> {children}
        </p>
      </div>
    );
  }
  return (
    <Empty
      className={cn(
        'items-start rounded-lg border border-dashed border-border-strong p-6 text-left',
        className,
      )}
    >
      <EmptyHeader className="max-w-prose items-start">
        {tone === 'done' ? (
          <EmptyMedia className="mb-1">
            <StateGlyph kind="verified" size={28} />
          </EmptyMedia>
        ) : null}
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
