'use client';
import { Radio } from 'lucide-react';
import { StateGlyph } from '@/components/nett/state-glyph';
import { Button } from '@/components/ui/button';
import { deviceStatusAction } from '@/lib/actions/device-status';
import { testCheckCopy } from '@/lib/shortcut/test-check-copy';
import { useTestCheck } from '@/lib/shortcut/use-test-check';
import { cn } from '@/lib/utils';
import { useHydrated } from '@/lib/use-hydrated';

interface ShortcutTestProps {
  device: { id: string; name: string } | null;
  timeZone: string;
}

const LIST = 'flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground marker:text-subtle';

/**
 * "Send a test SMS": listens for the first message from this device and turns green when it lands.
 * The title line is one persistent <output>, so each change of state is announced.
 */
export function ShortcutTest({ device, timeZone }: ShortcutTestProps) {
  const hydrated = useHydrated();
  const { state, listen } = useTestCheck(device?.id ?? null, deviceStatusAction);
  if (device === null) {
    return <p className="text-sm text-muted-foreground">Add a device in step 1 first.</p>;
  }
  const copy = testCheckCopy(state, device.name, timeZone);
  return (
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
      {copy.action === null ? null : (
        <Button onClick={listen} disabled={!hydrated} aria-busy={!hydrated} className="self-start">
          <Radio aria-hidden="true" />
          {copy.action}
        </Button>
      )}
    </div>
  );
}
