'use client';
import { Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import { TextField } from '@/components/nett/text-field';
import { Button } from '@/components/ui/button';
import { createDeviceAction } from '@/lib/actions/settings';
import { CopyField } from './copy-field';
import { useFormSubmit } from '@/lib/use-form-submit';

/** Add a phone: name it, get its write-only token once, then set up the Shortcut with it. */
interface AddDeviceProps {
  onCreated?: (created: CreatedSecret<DeviceView>) => void;
  /** Offer the Shortcut guide after creating. Off inside the guide itself. */
  setupLink?: boolean;
}

export function AddDevice({ onCreated, setupLink = true }: AddDeviceProps) {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<CreatedSecret<DeviceView> | null>(null);
  const [pending, startTransition] = useTransition();
  const handleOpen = useCallback(() => {
    setOpen(true);
    setCreated(null);
  }, []);
  const handleCreate = useCallback(
    (data: FormData) => {
      const name = data.get('deviceName');
      if (typeof name !== 'string' || name.trim() === '') return;
      startTransition(async () => {
        const result = await createDeviceAction(name.trim());
        if (!result.ok) {
          toast(result.error.title, { description: result.error.message });
          return;
        }
        setCreated(result.data);
        onCreated?.(result.data);
      });
    },
    [onCreated],
  );

  const { onSubmit: submit, ready } = useFormSubmit(handleCreate);
  if (!open) {
    return (
      <Button
        onClick={handleOpen}
        variant="outline"
        disabled={!ready}
        aria-busy={!ready}
        className="self-start"
      >
        <Smartphone aria-hidden="true" />
        Add device
      </Button>
    );
  }
  if (created !== null) {
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-mint bg-mint-tint/40 p-4">
        <CopyField
          id="device-token"
          label="Device token"
          value={created.token}
          copyLabel="Copy token"
          secret
          hint={`For ${created.item.name}. Shown once: nett keeps only a fingerprint of it. It can only send SMS, never read anything.`}
        />
        {setupLink ? (
          <Button asChild variant="outline" className="self-start">
            <Link href={`/settings/shortcut?device=${created.item.id}`}>Set up the Shortcut</Link>
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <TextField id="device-name" name="deviceName" label="Device name" placeholder="iPhone 15" required />
      <Button type="submit" disabled={pending || !ready} aria-busy={pending || !ready} className="self-start">
        Create device token
      </Button>
    </form>
  );
}
