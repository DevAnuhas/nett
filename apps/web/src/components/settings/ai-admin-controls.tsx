'use client';

import { useCallback, useTransition } from 'react';
import type { SubmitEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { updateAiAdminAction } from '@/lib/actions/ai-admin';
import { problemToast, showToast } from '@/lib/feedback/toasts';

export function AiAdminControls({ enabled, capMicroUsd }: { enabled: boolean; capMicroUsd: number }) {
  const [pending, startTransition] = useTransition();

  const save = useCallback((changes: { enabled?: boolean; capMicroUsd?: number }) => {
    startTransition(async () => {
      const result = await updateAiAdminAction(changes);
      if (result.ok) showToast('AI settings saved');
      else problemToast(result.error);
    });
  }, []);

  const onCap = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      save({ capMicroUsd: Number(form.get('capMicroUsd')) });
    },
    [save],
  );
  const toggle = useCallback(() => {
    save({ enabled: !enabled });
  }, [enabled, save]);

  return (
    <div className="flex flex-col items-start gap-3">
      <Button type="button" variant="outline" disabled={pending} onClick={toggle}>
        {enabled ? 'Pause AI' : 'Re-enable AI'}
      </Button>
      <form onSubmit={onCap} className="flex flex-wrap items-end gap-2">
        <label htmlFor="daily-ai-cap" className="text-sm font-medium">
          <span>Daily cap in millionths of a US dollar</span>
          <Input
            type="number"
            id="daily-ai-cap"
            name="capMicroUsd"
            min={0}
            max={5_000_000}
            step={1}
            required
            key={capMicroUsd}
            defaultValue={capMicroUsd}
          />
        </label>
        <Button type="submit" disabled={pending}>
          Save daily cap
        </Button>
      </form>
    </div>
  );
}
