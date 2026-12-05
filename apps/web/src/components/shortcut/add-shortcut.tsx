'use client';
import { Check, Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { CreatedSecret, DeviceView } from '@nett/server/contracts.ts';
import { CopyField } from '@/components/settings/copy-field';
import { Button } from '@/components/ui/button';
import { createDeviceAction, reissueDeviceTokenAction } from '@/lib/actions/settings';
import { copyWhenReady, nextDeviceName, tokenOf } from '@/lib/shortcut/connect';
import { SHORTCUT_FILE_PATH, SHORTCUT_NAME } from '@/lib/shortcut/file';
import type { UiError } from '@/lib/ui-error';
import { useHydrated } from '@/lib/use-hydrated';

type Phase =
  | { kind: 'idle' }
  | { kind: 'copied'; token: string }
  | { kind: 'copy-failed'; token: string }
  | { kind: 'failed'; error: UiError };

interface AddShortcutProps {
  /**
   * The device this setup already made, which no shortcut has used yet: the button re-issues its
   * token instead of making a second device (D-056). Null: the button makes a new device. If a
   * shortcut uses it before the tap, the server keeps its token (conflict) and the button makes a
   * new device from then on.
   */
  device: { id: string; name: string } | null;
  /** Names already used, so a new device gets a fresh one ("iPhone", "iPhone 2", …). */
  takenNames: readonly string[];
  onCreated: (created: CreatedSecret<DeviceView>) => void;
  /** Makes the device and its token: the server action, or a stand-in in tests. */
  createDevice?: typeof createDeviceAction;
  /** Gives `device` a new token: the server action, or a stand-in in tests. */
  reissueToken?: typeof reissueDeviceTokenAction;
}

/**
 * Step 1: one tap makes this iPhone's token (a new device's, or a new one for the device this setup
 * already made), copies it, and opens the signed shortcut. Shortcuts
 * then asks for the token once ("Paste your nett device token"). When the clipboard refuses, the
 * token is shown to copy by hand, and the shortcut opens from a link instead.
 *
 * The button is disabled while the token is made (Chromium then drops its focus) and gone once it
 * is, so focus is put on what comes next: the copy-by-hand instruction, the link to the shortcut,
 * or the button again after a refusal. Keyboard and screen-reader users stay in place.
 */
export function AddShortcut({
  device,
  takenNames,
  onCreated,
  createDevice = createDeviceAction,
  reissueToken = reissueDeviceTokenAction,
}: AddShortcutProps) {
  const hydrated = useHydrated();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [pending, startTransition] = useTransition();
  const addButton = useRef<HTMLButtonElement>(null);
  const openLink = useRef<HTMLAnchorElement>(null);
  const fallbackTitle = useRef<HTMLParagraphElement>(null);
  const newName = useMemo(() => nextDeviceName(takenNames), [takenNames]);
  // A device the server refused to re-issue because a shortcut now uses it: never asked again.
  const [inUseId, setInUseId] = useState<string | null>(null);
  const setupDevice = device !== null && device.id !== inUseId ? device : null;

  useEffect(() => {
    const next = {
      idle: null,
      copied: openLink,
      'copy-failed': fallbackTitle,
      failed: addButton,
    }[phase.kind];
    next?.current?.focus();
  }, [phase]);

  const handleAdd = useCallback(() => {
    const reissuing = setupDevice?.id ?? null;
    const creating = reissuing === null ? createDevice(newName) : reissueToken(reissuing);
    const token = tokenOf(creating);
    // Inside the tap, before anything is awaited: iOS Safari drops a later clipboard write.
    const copying = copyWhenReady(token, {
      clipboard: typeof navigator === 'undefined' ? undefined : navigator.clipboard,
      ClipboardItem: typeof ClipboardItem === 'undefined' ? undefined : ClipboardItem,
    });
    startTransition(async () => {
      const result = await creating;
      if (!result.ok) {
        if (reissuing !== null && result.error.code === 'conflict') setInUseId(reissuing);
        setPhase({ kind: 'failed', error: result.error });
        return;
      }
      onCreated(result.data);
      if (await copying) {
        setPhase({ kind: 'copied', token: result.data.token });
        globalThis.location.assign(SHORTCUT_FILE_PATH);
      } else {
        setPhase({ kind: 'copy-failed', token: result.data.token });
      }
    });
  }, [setupDevice, newName, onCreated, createDevice, reissueToken]);

  return (
    <>
      <p className="text-muted-foreground">
        {setupDevice === null ? (
          <>
            Adds the Nett shortcut to this iPhone and copies a token for it. Nett lists it under Devices as “
            {newName}”.
          </>
        ) : (
          <>
            Adds the Nett shortcut for <strong className="text-foreground">{setupDevice.name}</strong> and
            copies a new token for it, replacing the one shown when you added it.
          </>
        )}{' '}
        When Shortcuts asks for the token, paste it.
      </p>
      {phase.kind === 'copy-failed' || phase.kind === 'copied' ? null : (
        <Button
          ref={addButton}
          size="lg"
          onClick={handleAdd}
          disabled={!hydrated || pending}
          aria-busy={!hydrated || pending}
          className="self-start"
        >
          <Plus aria-hidden="true" />
          Add the Nett Shortcut
        </Button>
      )}
      {/* Mounted from the start, so screen readers announce the change. */}
      <div
        className={
          phase.kind === 'copied'
            ? 'flex flex-col gap-2 rounded-lg border border-mint bg-mint-tint/50 p-4'
            : 'flex flex-col gap-2'
        }
      >
        <output className="flex items-center gap-2 font-semibold empty:hidden">
          {phase.kind === 'copied' ? (
            <>
              <Check aria-hidden="true" className="size-5" />
              Token copied
            </>
          ) : null}
        </output>
        {phase.kind === 'copied' ? (
          <p className="text-sm text-muted-foreground">
            Paste it when Shortcuts asks for your {SHORTCUT_NAME} device token. Nothing opened?{' '}
            <a
              ref={openLink}
              href={SHORTCUT_FILE_PATH}
              className="font-medium text-foreground underline underline-offset-4"
            >
              Open the shortcut
            </a>
            .
          </p>
        ) : null}
      </div>
      {phase.kind === 'copy-failed' ? (
        <div className="flex flex-col gap-3 rounded-lg border border-mint bg-mint-tint/40 p-4">
          <p ref={fallbackTitle} tabIndex={-1} className="font-semibold outline-none">
            Copy this token, then add the shortcut
          </p>
          <CopyField
            id="shortcut-token"
            label="Your token"
            value={phase.token}
            copyLabel="Copy token"
            secret
            hint="Shown once. It can only send bank alerts to Nett, never read anything."
          />
          <Button asChild variant="outline" className="self-start">
            <a href={SHORTCUT_FILE_PATH}>Open the shortcut</a>
          </Button>
        </div>
      ) : null}
      {phase.kind === 'failed' ? (
        <p role="alert" className="text-sm text-attention">
          {phase.error.title}. {phase.error.message}
        </p>
      ) : null}
    </>
  );
}
