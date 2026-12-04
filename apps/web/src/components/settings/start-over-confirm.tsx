'use client';
import { START_OVER_PHRASE } from '@/lib/settings/start-over';
import { TypedConfirmButton } from './typed-confirm-button';

interface StartOverConfirmProps {
  /** The demo cannot start over. */
  disabled: boolean;
  /**
   * Starts over, once "start over" was typed, with what was typed (the server checks it again). The
   * sheet stays busy until it settles.
   */
  onStartOver: (typed: string) => Promise<void>;
}

/**
 * Start over's button and its ConfirmSheet: destructive, and the button inside works only once
 * "start over" (the owner's words) is typed. Other copy proposed: owner to confirm.
 */
export function StartOverConfirm({ disabled, onStartOver }: StartOverConfirmProps) {
  return (
    <TypedConfirmButton
      label="Start over"
      title="Start over?"
      consequence="Everything listed under Deletes goes, for good. Then you set nett up again."
      confirmLabel="Delete everything and start over"
      typedPhrase={START_OVER_PHRASE}
      disabled={disabled}
      onConfirm={onStartOver}
    />
  );
}
