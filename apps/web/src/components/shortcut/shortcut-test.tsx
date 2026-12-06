'use client';
import { Radio, Send } from 'lucide-react';
import type { ReactNode } from 'react';
import { StateGlyph } from '@/components/nett/state-glyph';
import { Button } from '@/components/ui/button';
import { deviceStatusAction } from '@/lib/actions/device-status';
import { testAlertLink } from '@/lib/shortcut/connect';
import { testCheckCopy } from '@/lib/shortcut/test-check-copy';
import { useTestCheck } from '@/lib/shortcut/use-test-check';
import { cn } from '@/lib/utils';
import { useHydrated } from '@/lib/use-hydrated';

interface ShortcutTestProps {
  device: { id: string; name: string } | null;
  timeZone: string;
  /** Shown instead of the check when there is no device yet. */
  noDevice: string;
  /** Said before the check until it turns green (what to do first). */
  intro?: ReactNode;
  /** More ways to test, shown below the check until it turns green. */
  children?: ReactNode;
}

const LIST = 'flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground marker:text-subtle';
const TEST_LINK = testAlertLink();

/**
 * Step 3: listens for the first message from this device and turns green when it lands. "Send a
 * test" runs the shortcut with a test alert (and starts listening). The title line is one
 * persistent <output>, so each change is announced.
 */
export function ShortcutTest({ device, timeZone, noDevice, intro, children }: ShortcutTestProps) {
  const hydrated = useHydrated();
  const { state, listen } = useTestCheck(device?.id ?? null, deviceStatusAction);
  if (device === null) return <p className="text-sm text-muted-foreground">{noDevice}</p>;
  const copy = testCheckCopy(state, device.name, timeZone);
  return (
    <>
      {state.kind === 'heard' ? null : intro}
      <div
        className={cn(
          'flex flex-col gap-3 rounded-lg border p-4',
          state.kind === 'heard' ? 'border-mint bg-mint-tint/50' : 'bg-card',
        )}
      >
        <output
          className={cn(
            'flex items-center gap-2 font-semibold empty:hidden',
            state.kind === 'failed' && 'text-attention',
          )}
        >
          {copy.glyph === null ? null : (
            <StateGlyph
              kind={copy.glyph}
              size={20}
              className={state.kind === 'listening' ? 'animate-pulse-soft' : undefined}
            />
          )}
          {copy.title}
        </output>
        {copy.detail === null ? null : <p className="text-sm text-muted-foreground">{copy.detail}</p>}
        {copy.tips.length === 0 ? null : (
          <ul className={LIST}>
            {copy.tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {state.kind === 'heard' ? null : (
            <Button asChild>
              <a href={TEST_LINK} onClick={listen}>
                <Send aria-hidden="true" />
                Send a test
              </a>
            </Button>
          )}
          {copy.action === null ? null : (
            <Button variant="outline" onClick={listen} disabled={!hydrated} aria-busy={!hydrated}>
              <Radio aria-hidden="true" />
              {copy.action}
            </Button>
          )}
        </div>
      </div>
      {state.kind === 'heard' ? null : children}
    </>
  );
}
