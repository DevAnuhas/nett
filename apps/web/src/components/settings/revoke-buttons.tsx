'use client';
import { useCallback } from 'react';
import { revokeAgentTokenAction, revokeDeviceAction, revokeGrantAction } from '@/lib/actions/settings';
import { ConfirmButton } from './confirm-button';

interface RevokeProps {
  kind: 'device' | 'agent' | 'grant';
  id: string;
  name: string;
}

const COPY = {
  device: {
    title: 'Revoke this device?',
    description:
      'Its Shortcut stops sending SMS to nett at once. You can add the phone again with a new token.',
    done: 'Device revoked',
  },
  agent: {
    title: 'Revoke this token?',
    description: 'Any agent using it loses access at once. This cannot be undone.',
    done: 'Token revoked',
  },
  grant: {
    title: 'Disconnect this app?',
    description: 'It loses access to nett at once. It can ask again, and you choose again.',
    done: 'App disconnected',
  },
} as const;

/** "Revoke <name>" (or "Disconnect <name>" for an app) behind the ConfirmSheet. */
export function RevokeButton({ kind, id, name }: RevokeProps) {
  const handleConfirm = useCallback(async () => {
    if (kind === 'device') return revokeDeviceAction(id);
    if (kind === 'agent') return revokeAgentTokenAction(id);
    return revokeGrantAction(id);
  }, [id, kind]);
  const copy = COPY[kind];
  // One verb through the whole flow: the row button, the sheet's button and the toast.
  const verb = kind === 'grant' ? 'Disconnect' : 'Revoke';
  return (
    <ConfirmButton
      label={`${verb} ${name}`}
      visibleLabel={verb}
      title={copy.title}
      description={copy.description}
      done={copy.done}
      onConfirm={handleConfirm}
    />
  );
}
