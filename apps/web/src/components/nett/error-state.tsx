'use client';
import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { UiError } from '@/lib/ui-error';
import { cn } from '@/lib/utils';
import { StateGlyph } from './state-glyph';

interface ErrorStateProps {
  error: UiError;
  /** Inline inside a section instead of filling it. */
  compact?: boolean;
  className?: string;
}

/** Says what went wrong in plain words and offers the one useful next step. */
export function ErrorState({ error, compact = false, className }: ErrorStateProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const handleRetry = useCallback(() => {
    startTransition(() => {
      router.refresh();
    });
  }, [router]);
  const calm = error.code === 'not_implemented';
  return (
    <Alert
      variant={calm ? 'default' : 'destructive'}
      role={calm ? 'status' : 'alert'}
      className={cn(
        'gap-x-3 rounded-lg',
        calm
          ? 'border-dashed border-border-strong bg-transparent'
          : 'border-destructive/35 bg-attention-tint',
        compact ? 'p-3.5' : 'p-5',
        className,
      )}
    >
      <StateGlyph
        kind={calm ? 'unverified' : 'mismatch'}
        size={20}
        className={calm ? 'text-subtle' : 'text-attention'}
      />
      <AlertTitle className="text-base font-semibold">{error.title}</AlertTitle>
      <AlertDescription className="text-sm text-muted-foreground">
        <p>{error.message}</p>
        {error.retryable ? (
          <Button
            variant="outline"
            onClick={handleRetry}
            disabled={pending}
            aria-busy={pending}
            className="mt-3"
          >
            <RefreshCw aria-hidden="true" />
            {pending ? 'Trying again' : 'Try again'}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
